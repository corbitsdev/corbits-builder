import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Target } from "@corbits-builder/isolation/target";
import * as dbModule from "../db/db.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { inputPath } from "../projects/input-paths.ts";
import { clearInputsCache, DESIGN_INPUTS, writeInputs } from "../projects/inputs.ts";
import { listedArtifacts } from "../projects/plan.ts";
import { fold, Project, unhandled } from "../projects/project.ts";
import { Session } from "../projects/session.ts";
import type { Live, SessionContext } from "../projects/shared.ts";
import {
  assertStateMachineInvariants,
  makeRealDeliverSession,
  runMbtStep,
  sha256,
  type ShadowModel,
} from "./state-machine-mbt.test.ts";

const blobs = new Map<string, Uint8Array>();
const recordsByProject = new Map<string, { seq: number; at: string; change: unknown }[]>();
const eventsByProject = new Map<string, unknown[]>();
let injectedDelay: (() => Promise<void>) | undefined;

const dbSpies: { mockRestore(): void }[] = [];

beforeAll(() => {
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

afterAll(() => {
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

function makeFakeTarget(): Target {
  return {
    paths: { workspace: "/tmp/w", home: "/tmp/h", bin: "/tmp/b", state: "/tmp/s", socket: "/tmp/s.sock" },
    modelText: (text: string) => text,
    hostPath: (path: string) => path,
    link: async () => {},
    exec: async () => ({ code: 0, output: "", timedOut: false }),
    start: () => {
      throw new Error("unused");
    },
    stop: async () => {},
    close: async () => {},
  };
}

type TestSession = Session & {
  deliverCount: number;
};

function makeTestSession(project: Project, options?: { workStanding?: () => Promise<{ admitted: boolean; hint?: string }> }): TestSession {
  const session = Object.create(Session.prototype) as Record<string, unknown>;
  let deliverCount = 0;
  session["project"] = project;
  session["catalog"] = CATALOG;
  session["live"] = new Map<string, Live>();
  session["taken"] = new Set<number>();
  session["answering"] = new Set<string>();
  session["stopping"] = undefined;
  session["stopCutoffSeq"] = 0;
  session["closed"] = false;
  session["lastSentMapHash"] = "";
  session["appFolder"] = join(project.root, "app");
  session["coordinatorWorkspace"] = join(project.root, "coordinator", "workspace");
  session["coordinatorTarget"] = makeFakeTarget();
  session["preview"] = { close: async () => {}, state: async () => ({ state: "not_built" }) };
  session["coordinator"] = { stop: async () => {} };
  session["closeCoordinator"] = async () => {};
  session["options"] = {
    dataDirectory: project.root,
    tenantId: "ws-invariant",
    model: { provider: "openai", model: "gpt-test" },
    forwarder: { grant: () => undefined },
    access: {
      preferences: () => ({}),
      pluginSettings: () => ({}),
      hasCredential: async () => true,
      workStanding: options?.workStanding ?? (async () => ({ admitted: true })),
    },
  };
  session["deliver"] = () => {
    if (session["closed"] === true || session["stopping"] !== undefined || session["turn"] !== undefined) return;
    if (unhandled(project.history()).length === 0) return;
    deliverCount += 1;
  };
  Object.defineProperty(session, "deliverCount", {
    get: () => deliverCount,
  });
  return session as unknown as TestSession;
}

const tempDirs: string[] = [];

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

describe("Invariant 1: Project.file() concurrency", () => {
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

async function runStopRaceTrial(project: Project, session: TestSession, rng: () => number, trial: number) {
  const runId = `agent-trial-${String(trial)}`;
  let closeCalls = 0;
  let closingPromise: Promise<void> | undefined;
  await project.record({
    type: "run.started",
    run: { runId, plugin: "coder", action: "build", workflow: "coder.build", role: "coder", assignment: "Build the app." },
  });
  const live: Live = {
    record: session.run(runId),
    loop: { stop: async () => {} } as unknown as Live["loop"],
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

  const beforeDeliver = session.deliverCount;
  await Promise.all([session.stopRun(runId, { notify: true }), live.close(), simulatedCompletion]);

  expect(closeCalls).toBe(1);
  const finalStatus = session.run(runId).status;
  const notes = project
    .history()
    .filter((event) => event.type === "note" && event.text.includes(runId))
    .map((event) => (event.type === "note" ? event.text : ""));

  if (finalStatus === "cancelled") {
    expect(notes.some((text) => text.includes("The person stopped agent"))).toBe(true);
    expect(notes.some((text) => text.includes("is done."))).toBe(false);
    expect(session.deliverCount).toBeGreaterThan(beforeDeliver);
  } else {
    expect(finalStatus).toBe("completed");
    expect(notes.some((text) => text.includes("is done."))).toBe(true);
  }
}

describe("Invariant 2: stopRun wake-up liveness and stop/close guards", () => {
  test("wakes coordinator, keeps close idempotent, and cancelled run never emits done", async () => {
    const rng = mulberry32(987654321);
    injectedDelay = () => Bun.sleep(Math.floor(rng() * 4));
    const project = await Project.open("proj-stop-liveness", "/tmp/proj-stop-liveness");
    const session = makeTestSession(project);

    for (let trial = 0; trial < 8; trial += 1) {
      await runStopRaceTrial(project, session, rng, trial);
    }

    await session.tell("before stop");
    const stopPromise = session.stop();
    await session.tell("arrived during stop");
    await stopPromise;
    const stillUnhandled = unhandled(project.history());
    expect(stillUnhandled.map((input) => (input.type === "message" ? input.text : ""))).toEqual(["arrived during stop"]);

    const eventsBeforeClose = project.history().length;
    await session.close();
    await session.tell("after close");
    await session.note("note after close");
    expect(project.history().length).toBe(eventsBeforeClose);
  });
});

describe("Invariant 3: session.answer() rerun error recovery", () => {
  test("catches rerun errors and wakes coordinator without stalling", async () => {
    const project = await Project.open("proj-answer-recover", "/tmp/proj-answer-recover");
    const session = makeTestSession(project, {
      workStanding: async () => {
        throw new Error("simulated rerun failure");
      },
    });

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

    expect(project.openQuestions()).toHaveLength(0);
    const notes = project.history().filter((event) => event.type === "note");
    expect(notes).toHaveLength(1);
    const noteText = notes[0]?.type === "note" ? notes[0].text : "";
    expect(noteText).toContain("Resuming the previous call failed: simulated rerun failure");
    expect(session.deliverCount).toBe(1);
  });
});

describe("Invariant 4: writeInputs() caching", () => {
  test("skips redundant blob reads on unchanged artifacts and removes stale files", async () => {
    const rng = mulberry32(424242);
    const workspace = await mkdtemp(join(tmpdir(), "builder-inputs-cache-"));
    tempDirs.push(workspace);
    const project = await Project.open("proj-inputs-cache", workspace);

    let contentReads = 0;
    const originalContent = project.content.bind(project);
    project.content = async (...args) => {
      contentReads += 1;
      return originalContent(...args);
    };

    const session = {
      project,
      listed: () => listedArtifacts(project.data),
    } as unknown as SessionContext;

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
  });
});

describe("Invariant 5: AnomalyCo tear-style 80-step seeded stateful MBT", () => {
  test("preserves all Project and Session state-machine invariants across 80 interleaved operations", async () => {
    const rng = mulberry32(2026121401);
    const workspaceRoot = await mkdtemp(join(tmpdir(), "builder-mbt-"));
    tempDirs.push(workspaceRoot);
    const projectId = "proj-mbt-80";

    let project = await Project.open(projectId, workspaceRoot);
    let session = makeRealDeliverSession(project, workspaceRoot);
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
          project = await Project.open(projectId, workspaceRoot);
          session = makeRealDeliverSession(project, workspaceRoot);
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
