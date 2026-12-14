import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Forwarder } from "../credentials/forward.ts";
import * as dbModule from "../db/db.ts";
import { acquireAppWriter, activeAppWriter, assertAppWriter, releaseAppWriter } from "./app-verify.ts";
import { inputPath } from "./input-paths.ts";
import { clearInputsCache, DESIGN_INPUTS, writeInputs } from "./inputs.ts";
import { fold, Project, unhandled } from "./project.ts";
import type { Session } from "./session.ts";
import {
  assertStateMachineInvariants,
  openTestSession,
  runMbtStep,
  sha256,
  type ShadowModel,
} from "./session-mbt-harness.ts";
import type { Live } from "./shared.ts";

const blobs = new Map<string, Uint8Array>();
const recordsByProject = new Map<string, { seq: number; at: string; change: unknown }[]>();
const eventsByProject = new Map<string, unknown[]>();
let injectedDelay: (() => Promise<void>) | undefined;

const dbSpies: { mockRestore(): void }[] = [];
const tempDirs: string[] = [];
let forwarder: Forwarder;

beforeAll(() => {
  forwarder = new Forwarder({
    resolve: async () => undefined,
    has: () => false,
    runKey: async () => "",
    bindRunKey: async () => ({ publicKey: "", state: "issued" }),
    forgetRunKey: async () => {},
  });
  dbSpies.push(
    spyOn(dbModule, "readRecords").mockImplementation(async (projectId: string) => [...(recordsByProject.get(projectId) ?? [])]),
    spyOn(dbModule, "appendRecord").mockImplementation(async (projectId: string, seq: number, change: unknown) => {
      if (injectedDelay) await injectedDelay();
      const list = recordsByProject.get(projectId) ?? [];
      if (list.some((row) => row.seq === seq)) throw new Error(`duplicate record seq ${String(seq)}`);
      list.push({ seq, at: new Date().toISOString(), change });
      recordsByProject.set(projectId, list);
    }),
    spyOn(dbModule, "readEvents").mockImplementation(async <E,>(projectId: string) => [...((eventsByProject.get(projectId) ?? []) as E[])]),
    spyOn(dbModule, "appendEvent").mockImplementation(async (projectId: string, seq: number, event: unknown) => {
      const list = eventsByProject.get(projectId) ?? [];
      if (list.length + 1 !== seq) throw new Error(`out-of-order event seq ${String(seq)}`);
      list.push(event);
      eventsByProject.set(projectId, list);
    }),
    spyOn(dbModule, "writeBlob").mockImplementation(async (key: string, bytes: Uint8Array) => {
      if (injectedDelay) await injectedDelay();
      blobs.set(key, new Uint8Array(bytes));
    }),
    spyOn(dbModule, "readBlob").mockImplementation(async (key: string) => blobs.get(key) as Uint8Array<ArrayBuffer> | undefined),
  );
});

afterEach(async () => {
  injectedDelay = undefined;
  blobs.clear();
  recordsByProject.clear();
  eventsByProject.clear();
  for (const dir of tempDirs.splice(0)) {
    clearInputsCache(dir);
    await rm(dir, { recursive: true, force: true });
  }
});

afterAll(() => {
  forwarder.stop();
  for (const spy of dbSpies.splice(0)) spy.mockRestore();
});

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function waitForSend(sendCount: () => number, expectedMin: number): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    if (sendCount() >= expectedMin) return;
    await Bun.sleep(5);
  }
}

async function runStopRaceTrial(session: Session, sendCount: () => number, rng: () => number, trial: number) {
  const { project } = session;
  const runId = `agent-trial-${String(trial)}`;
  let closeCalls = 0;
  let closingPromise: Promise<void> | undefined;
  await project.record({
    type: "run.started",
    run: { runId, plugin: "coder", action: "build", workflow: "coder.build", role: "coder", assignment: "Build the app." },
  });
  const live: Live = {
    record: session.run(runId),
    loop: {
      send: async () => ({ reply: "ok", outOfTime: false }),
      stop: async () => {},
    },
    close: () => {
      closingPromise ??= (async () => {
        closeCalls += 1;
        await Bun.sleep(1);
      })();
      return closingPromise;
    },
  };
  session.live.set(runId, live);

  const simulatedCompletion = (async () => {
    await Bun.sleep(Math.floor(rng() * 5));
    if (session.run(runId).status !== "running") return;
    await project.record({ type: "run.ended", runId, status: "completed" });
    if (session.run(runId).status !== "completed") return;
    await session.note(`Agent ${runId} (coder build) is done.`);
  })();

  const beforeDeliver = sendCount();
  await Promise.all([session.stopRun(runId, { notify: true }), live.close(), simulatedCompletion]);
  await waitForSend(sendCount, beforeDeliver + 1);

  expect(closeCalls).toBe(1);
  const finalStatus = session.run(runId).status;
  const notes = project
    .history()
    .filter((event) => event.type === "note" && event.text.includes(runId))
    .map((event) => (event.type === "note" ? event.text : ""));

  if (finalStatus === "cancelled") {
    expect(notes.some((text) => text.includes("The person stopped agent"))).toBe(true);
    expect(notes.some((text) => text.includes("is done."))).toBe(false);
    expect(sendCount()).toBeGreaterThan(beforeDeliver);
  } else {
    expect(finalStatus).toBe("completed");
    expect(notes.some((text) => text.includes("is done."))).toBe(true);
  }
}

describe("Project.file concurrency", () => {
  test("preserves strict version monotonicity and blob integrity under randomized concurrency", async () => {
    const rng = mulberry32(20261214);
    injectedDelay = () => Bun.sleep(Math.floor(rng() * 6));
    const project = await Project.open("proj-file-race", "/tmp/proj-file-race");
    const kinds = ["product_requirements", "build_plan", "design_option"] as const;

    const batch = Array.from({ length: 24 }, (_, idx) => {
      const kind = kinds[Math.floor(rng() * kinds.length)] ?? "product_requirements";
      const title = kind === "design_option" ? `Concept ${String(idx % 2)}` : `Title ${kind}`;
      const reuse = rng() < 0.15 && idx > 0;
      const content = reuse ? "# Shared body\nSame content." : `# Doc ${String(idx)}\nBody ${String(Math.floor(rng() * 100000))}`;
      return project.file({ kind, title, content });
    });

    const results = await Promise.all(batch);
    expect(results).toHaveLength(24);

    for (const artifact of project.data.artifacts) {
      const versions = artifact.versions.map((v) => v.version);
      expect(versions).toEqual(Array.from({ length: versions.length }, (_, i) => i + 1));
      for (const entry of artifact.versions) {
        const read = await project.content(artifact, entry.version);
        expect(read).toBeDefined();
        expect(sha256(read?.content ?? "")).toBe(entry.sha256);
      }
    }

    const changeSeqs = project.changeLog().map((entry) => entry.seq);
    expect(changeSeqs).toEqual(Array.from({ length: changeSeqs.length }, (_, i) => i + 1));
    expect(project.data).toEqual(fold(project.changeLog()));
  });
});

describe("single-writer app lock", () => {
  test("blocks a second concurrent inApp writer until the active writer releases", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-app-lock-"));
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({ projectId: "proj-app-lock", dataDirectory, forwarder });
    try {
      expect(activeAppWriter(session)).toBeUndefined();
      expect(acquireAppWriter(session, "agent-1", "start coder build")).toBeUndefined();
      expect(activeAppWriter(session)).toBe("agent-1");
      expect(acquireAppWriter(session, "agent-2", "start coder change")).toContain("agent-1 is already editing app/");
      expect(() => assertAppWriter(session, "agent-2", "start coder change")).toThrow("agent-1 is already editing app/");

      releaseAppWriter(session, "agent-2");
      expect(acquireAppWriter(session, "agent-3", "start coder change")).toContain("agent-1");

      releaseAppWriter(session, "agent-1");
      expect(activeAppWriter(session)).toBeUndefined();
      expect(acquireAppWriter(session, "agent-2", "start coder change")).toBeUndefined();
      releaseAppWriter(session, "agent-2");

      await session.project.record({
        type: "run.started",
        run: { runId: "agent-running-1", plugin: "coder", action: "build", workflow: "coder", role: "coder", assignment: "Build." },
      });
      expect(activeAppWriter(session)).toBe("agent-running-1");
      expect(acquireAppWriter(session, "agent-2", "start coder change")).toContain("agent-running-1");
    } finally {
      await session.close();
    }
  });
});

describe("stopRun wake-up liveness and stop/close guards", () => {
  test("wakes coordinator, keeps close idempotent, and cancelled run never emits done", async () => {
    const rng = mulberry32(987654321);
    injectedDelay = () => Bun.sleep(Math.floor(rng() * 4));
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-stop-liveness-"));
    tempDirs.push(dataDirectory);
    const { session, sendCount } = await openTestSession({ projectId: "proj-stop-liveness", dataDirectory, forwarder, delayMs: 2 });
    const { project } = session;

    for (let trial = 0; trial < 8; trial += 1) {
      await runStopRaceTrial(session, sendCount, rng, trial);
    }

    await session.tell("before stop");
    const stopPromise = session.stop();
    await session.tell("arrived during stop");
    await stopPromise;
    const stillUnhandled = unhandled(project.history());
    expect(stillUnhandled.map((input) => (input.type === "message" ? input.text : ""))).toEqual(["arrived during stop"]);

    await session.close();
    const eventsAfterClose = project.history().length;
    await session.tell("after close");
    await session.note("note after close");
    expect(project.history().length).toBe(eventsAfterClose);
  });
});

describe("session.answer rerun error recovery", () => {
  test("catches rerun errors and wakes coordinator without stalling", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-answer-recover-"));
    tempDirs.push(dataDirectory);
    const { session, sendCount } = await openTestSession({
      projectId: "proj-answer-recover",
      dataDirectory,
      forwarder,
      workStanding: async () => {
        throw new Error("simulated rerun failure");
      },
    });
    const { project } = session;
    try {
      const asked = await project.ask({
        asked: {
          questions: [
            {
              id: "q1",
              header: "Confirm",
              question: "Proceed?",
              options: [{ label: "Yes", description: "Proceed" }],
              multiple: false,
              custom: true,
            },
          ],
        },
        resume: {
          mode: "rerun",
          call: { plugin: "coder", action: "build", input: { instruction: "Build app" } },
        },
      });

      await session.answer(asked.id, { answers: { q1: ["Yes"] } });
      await waitForSend(sendCount, 1);

      expect(project.openQuestions()).toHaveLength(0);
      const notes = project.history().filter((event) => event.type === "note");
      expect(notes).toHaveLength(1);
      const noteText = notes[0]?.type === "note" ? notes[0].text : "";
      expect(noteText).toContain("Resuming the previous call failed: simulated rerun failure");
      expect(sendCount()).toBeGreaterThanOrEqual(1);
    } finally {
      await session.close();
    }
  });
});

describe("writeInputs SHA-256 caching", () => {
  test("skips redundant blob reads on unchanged artifacts and removes stale files", async () => {
    const rng = mulberry32(424242);
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-inputs-cache-"));
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({ projectId: "proj-inputs-cache", dataDirectory, forwarder });
    const { project } = session;
    const workspace = join(dataDirectory, "inputs-workspace");

    try {
      let contentReads = 0;
      const originalContent = project.content.bind(project);
      project.content = async (...args) => {
        contentReads += 1;
        return originalContent(...args);
      };

      const first = await project.file({ kind: "product_requirements", title: "PRD", content: "# PRD v1" });
      const second = await project.file({ kind: "build_plan", title: "Plan", content: "# Plan v1" });

      await writeInputs(session, workspace, DESIGN_INPUTS, true);
      expect(contentReads).toBe(2);
      expect(await readFile(join(workspace, inputPath("product_requirements")), "utf8")).toContain("# PRD v1");

      for (let step = 0; step < 15; step += 1) {
        const roll = rng();
        const before = contentReads;
        if (roll < 0.5) {
          await writeInputs(session, workspace, DESIGN_INPUTS, true);
          expect(contentReads - before).toBe(0);
        } else if (roll < 0.85) {
          const target = rng() < 0.5 ? first : second;
          await project.file({
            artifactId: target.artifactId,
            kind: target.kind,
            title: target.kind === "product_requirements" ? "PRD" : "Plan",
            content: `# Updated step ${String(step)}`,
          });
          await writeInputs(session, workspace, DESIGN_INPUTS, true);
          expect(contentReads - before).toBe(1);
        } else {
          const extra = await project.file({ kind: "file", title: `Note ${String(step)}`, content: `Body ${String(step)}` });
          await writeInputs(session, workspace, DESIGN_INPUTS, true);
          expect(contentReads - before).toBe(1);
          const savedPath = join(workspace, `.inputs/saved/${extra.artifactId}.md`);
          expect((await stat(savedPath)).isFile()).toBe(true);

          const beforeRemove = contentReads;
          await project.record({ type: "artifact.removed", artifactId: extra.artifactId });
          await writeInputs(session, workspace, DESIGN_INPUTS, true);
          expect(contentReads - beforeRemove).toBe(0);
          let exists = true;
          try {
            await stat(savedPath);
          } catch {
            exists = false;
          }
          expect(exists).toBe(false);
        }
      }
    } finally {
      clearInputsCache(workspace);
      await session.close();
    }
  });
});

describe("seeded stateful model-based test", () => {
  test("preserves Project and Session invariants across 80 interleaved operations", async () => {
    const rng = mulberry32(2026121401);
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-mbt-"));
    tempDirs.push(dataDirectory);
    const projectId = "proj-mbt-80";

    let opened = await openTestSession({ projectId, dataDirectory, forwarder });
    let session = opened.session;
    let project = session.project;
    const shadow: ShadowModel = {
      closed: false,
      artifacts: new Map(),
      openQuestions: new Set(),
      answeredQuestions: new Set(),
      activeInAppRunId: undefined,
    };
    let runSeq = 0;

    for (let step = 1; step <= 80; step += 1) {
      await runMbtStep({
        project,
        session,
        shadow,
        rng,
        step,
        nextRunId: () => `agent-mbt-${String(++runSeq)}`,
        reopen: async () => {
          opened = await openTestSession({ projectId, dataDirectory, forwarder });
          session = opened.session;
          project = session.project;
          shadow.closed = false;
          shadow.activeInAppRunId = undefined;
        },
      });
      await assertStateMachineInvariants(project, session, shadow, step);
    }

    if (!shadow.closed) {
      await session.close();
      shadow.closed = true;
      shadow.activeInAppRunId = undefined;
      await assertStateMachineInvariants(project, session, shadow, 81);
    }
  });
});
