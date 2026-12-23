import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as aiModule from "@corbits-builder/ai";
import { defineBuilderDirector, type Inference } from "@corbits-builder/ai";
import type { WorkStanding } from "@corbits-builder/schemas/plugin-settings";
import { DEFAULT_QUESTIONS } from "@corbits-builder/schemas/settings";
import { type } from "arktype";
import {
  PLAN_CHANGE_APPROVE_LABEL,
  PLAN_CHANGE_KEEP_LABEL,
  setPlanCommand,
} from "../coordinator/command-handlers.ts";
import {
  coordinatorPrompt,
  preferenceValues,
  rulesSection,
} from "../coordinator/prompt.ts";
import { coordinatorTools } from "../coordinator/commands.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { resolveSettings } from "../plugins/settings.ts";
import { readyPlanSteps } from "./plan.ts";
import type { BuilderPreferences } from "../settings/settings-records.ts";
import { Forwarder } from "../credentials/forward.ts";
import { openCore } from "../core/runtime.ts";
import { migrate } from "../db/db.ts";
import type { ProjectRecord } from "../db/store.ts";
import { failRun } from "./agent-output.ts";
import { fileFolder } from "./files.ts";
import { agentsCommand, spawn } from "./agents.ts";
import {
  clearInputsCache,
  DESIGN_INPUTS,
  inputPath,
  writeInputs,
} from "./inputs.ts";
import {
  atWork,
  conversationStatusOf,
  stepRunStatus,
} from "./project-routes-helpers.ts";
import { Project, unhandled } from "./project.ts";
import type { LiveEvent } from "./project-types.ts";
import { Session } from "./session.ts";
import { saveCommand } from "./session-files.ts";
import {
  assertStateMachineInvariants,
  attachRunEndInvariant,
  expectReject,
  makeStubTarget,
  openTestSession,
  runMbtStep,
  sha256,
  type ShadowModel,
} from "./session-mbt-harness.ts";
import type { Live } from "./shared.ts";
import { WORDING } from "./wording.ts";

const PLAN_CARD = type({ card: "string" });
const FILE_KINDS = ["product_requirements", "build_plan", "design_option"];

const tempDirs: string[] = [];
let forwarder: Forwarder;

beforeAll(async () => {
  await migrate();
  forwarder = new Forwarder({
    resolve: async () => undefined,
    has: () => false,
    runKey: async () => "",
    bindRunKey: async () => ({ publicKey: "", state: "issued" }),
    forgetRunKey: async () => {},
  });
});

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    clearInputsCache(dir);
    await rm(dir, { recursive: true, force: true });
  }
});

afterAll(() => {
  forwarder?.stop();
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

async function runStopRaceTrial(
  session: Session,
  sendCount: () => number,
  nextSend: () => Promise<void>,
  rng: () => number,
  trial: number,
) {
  const { project } = session;
  const runId = `agent-trial-${String(trial)}`;
  let closeCalls = 0;
  let closingPromise: Promise<void> | undefined;
  await project.record({
    type: "run.started",
    run: {
      runId,
      plugin: "coder",
      action: "build",
      workflow: "coder.build",
      role: "coder",
      assignment: "Build the app.",
    },
  });
  const live: Live = {
    record: session.run(runId),
    agent: {
      runId: `core-${runId}`,
      director: defineBuilderDirector({
        id: runId,
        systemPrompt: "test",
        model: session.options.model,
      }),
      send: async () => {
        throw new Error("The stopped agent must not receive input");
      },
      cancel: async () => {},
      close: async () => {},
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
  const delivered = nextSend();
  await Promise.all([
    session.stopRun(runId, { notify: true }),
    live.close(),
    simulatedCompletion,
  ]);
  await delivered;

  expect(closeCalls).toBe(1);
  const finalStatus = session.run(runId).status;
  const notes = project
    .history()
    .filter((event) => event.type === "note" && event.text.includes(runId));

  expect(["cancelled", "completed"]).toContain(finalStatus);
  expect(notes).toHaveLength(1);
  expect(sendCount()).toBeGreaterThan(beforeDeliver);
}

describe("Project.file concurrency", () => {
  test("preserves strict version monotonicity and blob integrity under randomized concurrency", async () => {
    const rng = mulberry32(20261214);
    const core = openCore({ dbPath: ":memory:" });
    const commitInput = core.commitInput.bind(core);
    spyOn(core, "commitInput").mockImplementation(async (...args) => {
      await Bun.sleep(Math.floor(rng() * 6));
      return commitInput(...args);
    });
    try {
      const runOptions = {
        tenantId: "ws-file-race",
        workspaceId: "ws-file-race",
        principal: undefined,
      };
      const project = await Project.open(
        "proj-file-race",
        "/tmp/proj-file-race",
        core,
        runOptions,
      );
      const batch = Array.from({ length: 24 }, (_, idx) => {
        const kind =
          FILE_KINDS[Math.floor(rng() * FILE_KINDS.length)] ??
          "product_requirements";
        const title =
          kind === "design_option"
            ? `Concept ${String(idx % 2)}`
            : `Title ${kind}`;
        const reuse = rng() < 0.15 && idx > 0;
        const content = reuse
          ? "# Shared body\nSame content."
          : `# Doc ${String(idx)}\nBody ${String(Math.floor(rng() * 100000))}`;
        return project.file({ kind, title, content });
      });

      const results = await Promise.all(batch);
      expect(results).toHaveLength(24);

      for (const artifact of project.data.artifacts) {
        const versions = artifact.versions.map((v) => v.version);
        expect(versions).toEqual(
          Array.from({ length: versions.length }, (_, i) => i + 1),
        );
        for (const entry of artifact.versions) {
          const read = await project.content(artifact, entry.version);
          expect(read).toBeDefined();
          expect(sha256(read?.content ?? "")).toBe(entry.sha256);
        }
      }

      const reopened = await Project.open(
        "proj-file-race",
        "/tmp/proj-file-race",
        core,
        runOptions,
      );
      expect(reopened.data).toEqual(project.data);
    } finally {
      await core.close();
    }
  });
});

describe("Project.file titles", () => {
  const runOptions = {
    tenantId: "ws-file-title",
    workspaceId: "ws-file-title",
    principal: undefined,
  };

  test("a new title on identical content renames the artifact live and after replay", async () => {
    const core = openCore({ dbPath: ":memory:" });
    try {
      const project = await Project.open(
        "proj-file-title",
        "/tmp/proj-file-title",
        core,
        runOptions,
      );
      const first = await project.file({
        kind: "product_requirements",
        title: "Old title",
        content: "# Same body",
      });
      const filedSeq = project.artifact(first.artifactId)?.filedSeq;
      if (filedSeq === undefined) throw new Error("Missing filing sequence");
      await project.approve(first.artifactId, first.version);
      const renamed = await project.file({
        kind: "product_requirements",
        title: "New title",
        content: "# Same body",
      });

      expect(renamed.title).toBe("New title");
      expect(renamed.version).toBe(first.version);
      const live = project.artifact("product_requirements");
      expect(live?.title).toBe("New title");
      expect(live?.versions).toHaveLength(1);
      expect(live?.filedSeq).toBe(filedSeq);
      expect(live?.approvedVersion).toBe(renamed.version);
      await project.file({
        kind: "product_requirements",
        title: "New title",
        content: "# Revised body",
      });
      expect(project.artifact(first.artifactId)?.filedSeq).toBeGreaterThan(
        filedSeq,
      );

      const reopened = await Project.open(
        "proj-file-title",
        "/tmp/proj-file-title",
        core,
        runOptions,
      );
      expect(reopened.artifact("product_requirements")?.title).toBe(
        "New title",
      );
      expect(reopened.data).toEqual(project.data);
    } finally {
      await core.close();
    }
  });

  test("identical content and title files no new event or version", async () => {
    const core = openCore({ dbPath: ":memory:" });
    try {
      const project = await Project.open(
        "proj-file-title-same",
        "/tmp/proj-file-title-same",
        core,
        runOptions,
      );
      const entry = {
        kind: "product_requirements",
        title: "Same title",
        content: "# Same body",
      };
      await project.file(entry);
      const headBefore = (await core.readSnapshot(project.coreRunId)).head;
      const again = await project.file(entry);

      expect(again.version).toBe(1);
      expect((await core.readSnapshot(project.coreRunId)).head).toBe(
        headBefore,
      );
      expect(project.artifact("product_requirements")?.versions).toHaveLength(
        1,
      );
    } finally {
      await core.close();
    }
  });
});

describe("single-writer app lock", () => {
  test("blocks a second concurrent inApp writer until the active writer releases", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-app-lock-"));
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId: "proj-app-lock",
      dataDirectory,
      forwarder,
    });
    try {
      expect(session.activeAppWriter()).toBeUndefined();
      expect(
        session.acquireAppWriter("agent-1", "start coder build"),
      ).toBeUndefined();
      expect(session.activeAppWriter()).toBe("agent-1");
      expect(
        session.acquireAppWriter("agent-2", "start coder change"),
      ).toContain("agent-1");

      session.releaseAppWriter("agent-2");
      expect(
        session.acquireAppWriter("agent-3", "start coder change"),
      ).toContain("agent-1");

      session.releaseAppWriter("agent-1");
      expect(session.activeAppWriter()).toBeUndefined();
      expect(
        session.acquireAppWriter("agent-2", "start coder change"),
      ).toBeUndefined();
      session.releaseAppWriter("agent-2");

      await session.project.record({
        type: "run.started",
        run: {
          runId: "agent-running-1",
          plugin: "coder",
          action: "build",
          workflow: "coder",
          role: "coder",
          assignment: "Build.",
        },
      });
      expect(session.activeAppWriter()).toBe("agent-running-1");
      expect(
        session.acquireAppWriter("agent-2", "start coder change"),
      ).toContain("agent-running-1");
    } finally {
      await session.close();
    }
  });
});

describe("one run per concept", () => {
  const startWorkbench = (session: Session) =>
    spawn(session, {
      workflow: "designer",
      context: {
        plugin: "designer",
        action: "mockup",
        values: "",
        step: undefined,
        minutes: 5,
        kind: undefined,
      },
      concept: { label: "Workbench", direction: "Tables." },
      assignment: () => {
        throw new Error("set up");
      },
    });

  test("refuses competing concept starts and blocks resume while the concept is active", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-concept-"));
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId: "proj-concept",
      dataDirectory,
      forwarder,
    });
    const sandboxEntered = Promise.withResolvers<void>();
    const sandboxGate = Promise.withResolvers<void>();
    const sandboxSpy = spyOn(Session.prototype, "sandbox").mockImplementation(
      async () => {
        sandboxEntered.resolve();
        await sandboxGate.promise;
        throw new Error("sandbox down");
      },
    );
    try {
      const [first, second] = await Promise.allSettled([
        startWorkbench(session),
        startWorkbench(session),
      ]);
      expect(first).toMatchObject({ reason: { message: "set up" } });
      expect(second).toMatchObject({
        reason: { message: expect.stringContaining("already working") },
      });
      await expectReject(startWorkbench(session), "set up");

      const run = (runId: string) => ({
        runId,
        plugin: "designer",
        action: "mockup",
        workflow: "designer",
        role: "designer",
        concept: "Workbench",
        assignment: "Draft.",
      });
      await session.project.record({
        type: "run.started",
        run: run("agent-paused"),
      });
      await session.project.record({
        type: "run.paused",
        runId: "agent-paused",
        reason: "Paused.",
      });
      await session.project.record({
        type: "run.started",
        run: run("agent-active"),
      });
      expect(
        (
          await agentsCommand(session, {
            operation: "continue",
            id: "agent-paused",
          })
        ).content,
      ).toContain("already working");

      await session.project.record({
        type: "run.ended",
        runId: "agent-active",
        status: "completed",
      });
      const pending = agentsCommand(session, {
        operation: "continue",
        id: "agent-paused",
      });
      await Promise.race([sandboxEntered.promise, pending]);
      expect(session.run("agent-paused").status).toBe("running");

      await session.project.record({
        type: "run.ended",
        runId: "agent-paused",
        status: "cancelled",
      });
      await expectReject(startWorkbench(session), "set up");
      sandboxGate.resolve();
      await expectReject(pending, "sandbox down");
    } finally {
      sandboxGate.resolve();
      sandboxSpy.mockRestore();
      await session.close();
    }
  });
});

describe("stopRun wake-up liveness and stop/close guards", () => {
  test("wakes coordinator, keeps close idempotent, and cancelled run never emits done", async () => {
    const rng = mulberry32(987654321);
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-stop-liveness-"),
    );
    tempDirs.push(dataDirectory);
    const { session, sendCount, nextSend } = await openTestSession({
      projectId: "proj-stop-liveness",
      dataDirectory,
      forwarder,
      delayMs: 2,
    });
    const { project } = session;

    for (let trial = 0; trial < 8; trial += 1) {
      await runStopRaceTrial(session, sendCount, nextSend, rng, trial);
    }

    await session.tell("before stop");
    const stopPromise = session.stop();
    await session.tell("arrived during stop");
    await stopPromise;
    const stillUnhandled = unhandled(project.history());
    expect(
      stillUnhandled.map((input) =>
        input.type === "message" ? input.text : "",
      ),
    ).toEqual(["arrived during stop"]);

    await session.close();
    const eventsAfterClose = project.history().length;
    await session.tell("after close");
    await session.note("note after close");
    expect(project.history().length).toBe(eventsAfterClose);
  });
});

describe("session.answer rerun error recovery", () => {
  test("catches rerun errors and wakes coordinator without stalling", async () => {
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-answer-recover-"),
    );
    tempDirs.push(dataDirectory);
    const { session, sendCount, nextSend } = await openTestSession({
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
          call: {
            plugin: "coder",
            action: "build",
            input: { instruction: "Build app" },
          },
        },
      });

      const sent = nextSend();
      await session.answer(asked.id, { answers: { q1: ["Yes"] } });
      await sent;

      expect(project.openQuestions()).toHaveLength(0);
      const notes = project.history().filter((event) => event.type === "note");
      expect(notes).toHaveLength(1);
      const noteText = notes[0]?.type === "note" ? notes[0].text : "";
      expect(noteText).toContain("simulated rerun failure");
      expect(sendCount()).toBeGreaterThanOrEqual(1);
    } finally {
      await session.close();
    }
  });
});

test("agents get an app that was saved from another folder", async () => {
  const dataDirectory = await mkdtemp(join(tmpdir(), "builder-inputs-app-"));
  tempDirs.push(dataDirectory);
  const { session } = await openTestSession({
    projectId: "proj-inputs-app",
    dataDirectory,
    forwarder,
  });
  const folder = join(dataDirectory, "site");
  const workspace = join(dataDirectory, "inputs-workspace");
  try {
    await mkdir(folder);
    await writeFile(join(folder, "index.html"), "hello");
    const { project } = session;
    const files = await fileFolder(session.core, project.id, folder);
    const { artifactId } = await project.file({
      kind: "app",
      title: "App",
      content: "",
      files,
    });
    await writeInputs(session, workspace, DESIGN_INPUTS, false);
    const copy = join(workspace, ".inputs/saved", artifactId, "index.html");
    expect(await readFile(copy, "utf8")).toBe("hello");

    const page = new Map([["index.html", new TextEncoder().encode("new")]]);
    const next = await project.file({
      kind: "app",
      title: "App",
      content: page,
    });
    expect(next.version).toBe(2);
  } finally {
    await session.close();
  }
});

describe("writeInputs SHA-256 caching", () => {
  test("skips redundant blob reads on unchanged artifacts and removes stale files", async () => {
    const rng = mulberry32(424242);
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-inputs-cache-"),
    );
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId: "proj-inputs-cache",
      dataDirectory,
      forwarder,
    });
    const { project } = session;
    const workspace = join(dataDirectory, "inputs-workspace");

    try {
      let contentReads = 0;
      const originalContent = project.content.bind(project);
      project.content = async (...args) => {
        contentReads += 1;
        return originalContent(...args);
      };

      const first = await project.file({
        kind: "product_requirements",
        title: "PRD",
        content: "# PRD v1",
      });
      const second = await project.file({
        kind: "build_plan",
        title: "Plan",
        content: "# Plan v1",
      });

      await writeInputs(session, workspace, DESIGN_INPUTS, true);
      expect(contentReads).toBe(2);
      expect(
        await readFile(
          join(workspace, inputPath("product_requirements")),
          "utf8",
        ),
      ).toContain("# PRD v1");

      const verifyUnchanged = async () => {
        const before = contentReads;
        await writeInputs(session, workspace, DESIGN_INPUTS, true);
        expect(contentReads - before).toBe(0);
      };

      const verifyUpdated = async (target: typeof first, step: number) => {
        const before = contentReads;
        await project.file({
          artifactId: target.artifactId,
          kind: target.kind,
          title: target.kind === "product_requirements" ? "PRD" : "Plan",
          content: `# Updated step ${String(step)}`,
        });
        await writeInputs(session, workspace, DESIGN_INPUTS, true);
        expect(contentReads - before).toBe(1);
      };

      const verifyAddedAndRemoved = async (step: number) => {
        const before = contentReads;
        const extra = await project.file({
          kind: "file",
          title: `Note ${String(step)}`,
          content: `Body ${String(step)}`,
        });
        await writeInputs(session, workspace, DESIGN_INPUTS, true);
        expect(contentReads - before).toBe(1);
        const savedPath = join(
          workspace,
          `.inputs/saved/${extra.artifactId}.md`,
        );
        expect((await stat(savedPath)).isFile()).toBe(true);

        const beforeRemove = contentReads;
        await project.record({
          type: "artifact.removed",
          artifactId: extra.artifactId,
        });
        await writeInputs(session, workspace, DESIGN_INPUTS, true);
        expect(contentReads - beforeRemove).toBe(0);
        let existsAfter = true;
        try {
          await stat(savedPath);
        } catch {
          existsAfter = false;
        }
        expect(existsAfter).toBe(false);
      };

      for (let step = 0; step < 15; step += 1) {
        const roll = rng();
        if (roll < 0.5) {
          await verifyUnchanged();
        } else if (roll < 0.85) {
          await verifyUpdated(rng() < 0.5 ? first : second, step);
        } else {
          await verifyAddedAndRemoved(step);
        }
      }
    } finally {
      clearInputsCache(workspace);
      await session.close();
    }
  });
});

describe("seeded stateful model-based test", () => {
  for (const seed of [2026121401, 2026121402, 2026121403]) {
    test(`preserves Project and Session invariants across 80 interleaved operations (seed ${String(seed)})`, async () => {
      const rng = mulberry32(seed);
      const dataDirectory = await mkdtemp(join(tmpdir(), "builder-mbt-"));
      tempDirs.push(dataDirectory);
      const projectId = `proj-mbt-${String(seed)}`;
      const core = openCore({ dbPath: ":memory:" });

      try {
        let opened = await openTestSession({
          projectId,
          dataDirectory,
          forwarder,
          core,
        });
        let session = opened.session;
        let project = session.project;
        const shadow: ShadowModel = {
          closed: false,
          artifacts: new Map(),
          openQuestions: new Set(),
          answeredQuestions: new Set(),
          activeInAppRunId: undefined,
          runEndViolations: [],
        };
        let detachInvariant = attachRunEndInvariant(
          session,
          shadow.runEndViolations,
        );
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
              detachInvariant();
              opened = await openTestSession({
                projectId,
                dataDirectory,
                forwarder,
                core,
              });
              session = opened.session;
              project = session.project;
              detachInvariant = attachRunEndInvariant(
                session,
                shadow.runEndViolations,
              );
              shadow.closed = false;
              shadow.activeInAppRunId = undefined;
            },
          });
          await assertStateMachineInvariants(project, session, shadow, step);
        }

        detachInvariant();
        if (!shadow.closed) {
          await session.close();
          shadow.closed = true;
          shadow.activeInAppRunId = undefined;
          await assertStateMachineInvariants(project, session, shadow, 81);
        }
      } finally {
        await core.close();
      }
    });
  }
});

describe("turn-end ordering, fast stop abort, and route status agreement", () => {
  test("marks inputs handled before emitting message.run.ended so atWork is immediately false", async () => {
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-run-end-order-"),
    );
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId: "proj-run-end-order",
      dataDirectory,
      forwarder,
      delayMs: 5,
    });
    try {
      const observed: {
        atWork: boolean;
        runState: string;
        unhandledCount: number;
      }[] = [];
      let ended!: () => void;
      const runEnded = new Promise<void>((resolve) => {
        ended = resolve;
      });
      const unsubscribe = session.project.subscribe((heard) => {
        if (!("run" in heard) || heard.run.type !== "message.run.ended") return;
        observed.push({
          atWork: atWork(session),
          runState: conversationStatusOf(session),
          unhandledCount: unhandled(session.project.history()).length,
        });
        ended();
      });
      try {
        await session.tell("Hello coordinator");
        await runEnded;
      } finally {
        unsubscribe();
      }
      expect(observed).toEqual([
        { atWork: false, runState: "idle", unhandledCount: 0 },
      ]);
    } finally {
      await session.close();
    }
  });

  test("session.stop() aborts slow in-flight Core inference in <500ms and next turn succeeds cleanly", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-stop-abort-"));
    tempDirs.push(dataDirectory);

    let callIndex = 0;
    let firstAborted = false;
    const sandboxSpy = spyOn(Session.prototype, "sandbox").mockResolvedValue({
      target: makeStubTarget(),
      close: async () => {},
    });
    const inferenceSpy = spyOn(
      aiModule,
      "createModelInference",
    ).mockImplementation(() => ({
      complete: async (_input, _context, signal) => {
        callIndex += 1;
        if (callIndex === 1) {
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(resolve, 10_000);
            const onAbort = () => {
              firstAborted = true;
              clearTimeout(timer);
              reject(new DOMException("Aborted", "AbortError"));
            };
            if (signal.aborted) onAbort();
            else signal.addEventListener("abort", onAbort, { once: true });
          });
        }
        return {
          ok: true,
          output: {
            turn: {
              role: "assistant",
              at: new Date().toISOString(),
              content: [{ type: "text", text: "recovered after stop" }],
            },
            stopReason: "end",
            usage: {
              input: 2,
              output: 3,
              cacheRead: 0,
              cacheWrite: 0,
              thinking: 0,
            },
          },
        };
      },
    }));

    try {
      const session = await Session.open("proj-stop-abort", {
        projectName: () => ({ state: "named", title: "Test" }),
        dataDirectory,
        coreDbPath: ":memory:",
        tenantId: "ws-stop-abort",
        model: {
          provider: "openai",
          model: "gpt-test",
          baseURL: "https://api.openai.com/v1",
          key: "test-key",
        },
        forwarder,
        access: {
          hasCredential: async () => true,
          credential: async () => undefined,
          preferences: () => ({}),
          pluginSettings: () => ({}),
          workStanding: async () => ({ admitted: true }),
        },
      });
      try {
        await session.tell("Run something slow");
        for (let i = 0; i < 60; i += 1) {
          if (callIndex >= 1) break;
          await Bun.sleep(10);
        }
        expect(callIndex).toBe(1);

        const t0 = performance.now();
        await session.stop();
        const elapsedMs = performance.now() - t0;

        expect(firstAborted).toBe(true);
        expect(elapsedMs).toBeLessThan(500);
        expect(atWork(session)).toBe(false);
        expect(session.working()).toHaveLength(0);
        expect(
          session.project.history().filter((event) => event.type === "error"),
        ).toHaveLength(0);

        let secondDone!: () => void;
        const secondEnded = new Promise<void>((resolve) => {
          secondDone = resolve;
        });
        const unsubscribe = session.project.subscribe((heard) => {
          if ("run" in heard && heard.run.type === "message.run.ended")
            secondDone();
        });
        try {
          await session.tell("Now reply normally");
          await secondEnded;
        } finally {
          unsubscribe();
        }

        expect(callIndex).toBe(2);
        expect(atWork(session)).toBe(false);
        const replies = session.project
          .history()
          .filter(
            (event) => event.type === "message" && event.from === "builder",
          )
          .map((event) => (event.type === "message" ? event.text : ""));
        expect(replies).toContain("recovered after stop");
      } finally {
        await session.close();
      }
    } finally {
      inferenceSpy.mockRestore();
      sandboxSpy.mockRestore();
    }
  });

  test("conversationStatusOf and stepRunStatus agree across active specialist, idle, and open question states", async () => {
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-status-agree-"),
    );
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId: "proj-status-agree",
      dataDirectory,
      forwarder,
    });
    const record: ProjectRecord = {
      projectId: "proj-status-agree",
      tenantId: "ws-session-test",
      title: "Status Agreement",
      status: "active",
      shippedAt: null,
      profile: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    try {
      expect(unhandled(session.project.history())).toHaveLength(0);
      expect(conversationStatusOf(session)).toBe("idle");
      expect(
        stepRunStatus(
          record,
          session.project.history(),
          session.working().length,
        ).status,
      ).toBe("idle");

      await session.project.record({
        type: "run.started",
        run: {
          runId: "agent-coder-1",
          plugin: "coder",
          action: "build",
          workflow: "coder",
          role: "coder",
          assignment: "Build app",
        },
      });
      expect(unhandled(session.project.history())).toHaveLength(0);
      expect(conversationStatusOf(session)).toBe("working");
      expect(
        stepRunStatus(
          record,
          session.project.history(),
          session.working().length,
        ).status,
      ).toBe("running");

      await session.project.record({
        type: "run.ended",
        runId: "agent-coder-1",
        status: "completed",
      });
      expect(conversationStatusOf(session)).toBe("idle");
      expect(
        stepRunStatus(
          record,
          session.project.history(),
          session.working().length,
        ).status,
      ).toBe("idle");

      await session.project.ask({
        asked: {
          questions: [
            {
              id: "q-agree",
              header: "Approve",
              question: "Ready to proceed?",
              options: [{ label: "Yes", description: "Go" }],
              multiple: false,
              custom: true,
            },
          ],
        },
      });
      expect(conversationStatusOf(session)).toBe("question");
      expect(
        stepRunStatus(
          record,
          session.project.history(),
          session.working().length,
        ).status,
      ).toBe("waiting");
    } finally {
      await session.close();
    }
  });
});

describe("Session.close() non-blocking shutdown and interrupted subagent status", () => {
  test("returns promptly (<500ms) during an in-flight turn and never marks an interrupted subagent completed", async () => {
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-close-inflight-"),
    );
    tempDirs.push(dataDirectory);

    let inferStarted = 0;
    const sandboxSpy = spyOn(Session.prototype, "sandbox").mockResolvedValue({
      target: makeStubTarget(),
      close: async () => {},
    });
    const inferenceSpy = spyOn(
      aiModule,
      "createModelInference",
    ).mockImplementation(() => ({
      complete: async (_input, _context, signal) => {
        inferStarted += 1;
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, 10_000);
          signal.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true },
          );
        });
        return {
          ok: true,
          output: {
            turn: {
              role: "assistant",
              at: new Date().toISOString(),
              content: [{ type: "text", text: "should-not-complete" }],
            },
            stopReason: "end",
            usage: {
              input: 1,
              output: 1,
              cacheRead: 0,
              cacheWrite: 0,
              thinking: 0,
            },
          },
        };
      },
    }));

    try {
      const session = await Session.open("proj-close-inflight", {
        projectName: () => ({ state: "named", title: "Test" }),
        dataDirectory,
        coreDbPath: ":memory:",
        tenantId: "ws-close-test",
        model: {
          provider: "openai",
          model: "gpt-test",
          baseURL: "https://api.openai.com/v1",
          key: "test-key",
        },
        forwarder,
        access: {
          hasCredential: async () => true,
          credential: async () => undefined,
          preferences: () => ({}),
          pluginSettings: () => ({}),
          workStanding: async () => ({ admitted: true }),
        },
      });

      // Start an in-flight coordinator turn and an in-flight subagent.
      await session.tell("Please build something slow");
      const { runId } = await spawn(session, {
        workflow: "agent",
        context: {
          plugin: "builder",
          action: "agent",
          values: "",
          step: undefined,
          minutes: 5,
          kind: undefined,
        },
        assignment: () => "Slow subagent task",
      });

      // Wait until both the coordinator and subagent have entered inference.
      for (let i = 0; i < 60; i += 1) {
        if (inferStarted >= 2) break;
        await Bun.sleep(10);
      }
      expect(inferStarted).toBeGreaterThanOrEqual(2);

      const t0 = performance.now();
      await session.close();
      const elapsedMs = performance.now() - t0;

      expect(elapsedMs).toBeLessThan(500);
      // Give any background microtasks a tick to settle and confirm the subagent is never marked completed.
      await Bun.sleep(30);
      expect(session.run(runId).status).not.toBe("completed");
    } finally {
      inferenceSpy.mockRestore();
      sandboxSpy.mockRestore();
    }
  });
});

describe("Core hard cutover and failure surfacing regressions", () => {
  test("idle session.stop() preserves Core conversation history and runId on the next turn", async () => {
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-idle-stop-history-"),
    );
    tempDirs.push(dataDirectory);

    const seenMessageCounts: number[] = [];
    const sandboxSpy = spyOn(Session.prototype, "sandbox").mockResolvedValue({
      target: makeStubTarget(),
      close: async () => {},
    });
    const inferenceSpy = spyOn(
      aiModule,
      "createModelInference",
    ).mockImplementation(() => ({
      complete: async (input) => {
        seenMessageCounts.push(input.turns.length);
        return {
          ok: true,
          output: {
            turn: {
              role: "assistant",
              at: new Date().toISOString(),
              content: [
                {
                  type: "text",
                  text: `reply-${String(seenMessageCounts.length)}`,
                },
              ],
            },
            stopReason: "end",
            usage: {
              input: 2,
              output: 2,
              cacheRead: 0,
              cacheWrite: 0,
              thinking: 0,
            },
          },
        };
      },
    }));

    try {
      const session = await Session.open("proj-idle-stop", {
        projectName: () => ({ state: "named", title: "Test" }),
        dataDirectory,
        coreDbPath: ":memory:",
        tenantId: "ws-idle-stop",
        model: {
          provider: "openai",
          model: "gpt-test",
          baseURL: "https://api.openai.com/v1",
          key: "test-key",
        },
        forwarder,
        access: {
          hasCredential: async () => true,
          credential: async () => undefined,
          preferences: () => ({}),
          pluginSettings: () => ({}),
          workStanding: async () => ({ admitted: true }),
        },
      });
      try {
        const waitTurnEnd = () =>
          new Promise<void>((resolve) => {
            const unsub = session.project.subscribe((heard) => {
              if ("run" in heard && heard.run.type === "message.run.ended") {
                unsub();
                resolve();
              }
            });
          });

        const firstDone = waitTurnEnd();
        await session.tell("Remember the codeword: saffron");
        await firstDone;
        const firstRunId = session.coreRunIdOf("coordinator");
        expect(typeof firstRunId).toBe("string");

        // Stop while completely idle; must NOT queue input.cancel into Core.
        await session.stop();

        const secondDone = waitTurnEnd();
        await session.tell("What was the codeword?");
        await secondDone;
        const secondRunId = session.coreRunIdOf("coordinator");

        expect(secondRunId).toBe(firstRunId);
        expect(seenMessageCounts).toHaveLength(2);
        expect(seenMessageCounts[1] ?? 0).toBeGreaterThan(
          seenMessageCounts[0] ?? 0,
        );
      } finally {
        await session.close();
      }
    } finally {
      inferenceSpy.mockRestore();
      sandboxSpy.mockRestore();
    }
  });

  test("Turn 1 specialist cancel cancels Core cleanly via runtime.start() before runtime.run()", async () => {
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-turn1-cancel-"),
    );
    tempDirs.push(dataDirectory);

    let enteredSpecialistInference = false;
    const sandboxSpy = spyOn(Session.prototype, "sandbox").mockResolvedValue({
      target: makeStubTarget(),
      close: async () => {},
    });
    const inferenceSpy = spyOn(
      aiModule,
      "createModelInference",
    ).mockImplementation(() => ({
      complete: async (_input, context, signal) => {
        if (context.directorRef !== "coordinator") {
          enteredSpecialistInference = true;
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(resolve, 10_000);
            const onAbort = () => {
              clearTimeout(timer);
              reject(new DOMException("Aborted", "AbortError"));
            };
            if (signal.aborted) onAbort();
            else signal.addEventListener("abort", onAbort, { once: true });
          });
        }
        return {
          ok: true,
          output: {
            turn: {
              role: "assistant",
              at: new Date().toISOString(),
              content: [{ type: "text", text: "ok" }],
            },
            stopReason: "end",
            usage: {
              input: 1,
              output: 1,
              cacheRead: 0,
              cacheWrite: 0,
              thinking: 0,
            },
          },
        };
      },
    }));

    try {
      const session = await Session.open("proj-turn1-cancel", {
        projectName: () => ({ state: "named", title: "Test" }),
        dataDirectory,
        coreDbPath: ":memory:",
        tenantId: "ws-turn1-cancel",
        model: {
          provider: "openai",
          model: "gpt-test",
          baseURL: "https://api.openai.com/v1",
          key: "test-key",
        },
        forwarder,
        access: {
          hasCredential: async () => true,
          credential: async () => undefined,
          preferences: () => ({}),
          pluginSettings: () => ({}),
          workStanding: async () => ({ admitted: true }),
        },
      });
      try {
        const { runId } = await spawn(session, {
          workflow: "agent",
          context: {
            plugin: "builder",
            action: "agent",
            values: "",
            step: undefined,
            minutes: 5,
            kind: undefined,
          },
          assignment: () => "Slow first turn task",
        });

        for (let i = 0; i < 60; i += 1) {
          if (enteredSpecialistInference) break;
          await Bun.sleep(10);
        }
        expect(enteredSpecialistInference).toBe(true);
        expect(session.core.childDirectorCount).toBe(1);
        const live = session.live.get(runId);
        // Active Core runId is already known during Turn 1 before runtime.run() finishes.
        const coreRunId = live?.agent.runId;
        expect(typeof coreRunId).toBe("string");

        const t0 = performance.now();
        await session.stopRun(runId);
        expect(performance.now() - t0).toBeLessThan(500);
        expect(session.run(runId).status).toBe("cancelled");
        if (coreRunId === undefined) {
          throw new Error("Expected coreRunId during Turn 1");
        }
        let finalCoreStatus = (await session.core.runtime.state(coreRunId))
          .status.status;
        for (let i = 0; i < 40 && finalCoreStatus !== "cancelled"; i += 1) {
          await Bun.sleep(10);
          finalCoreStatus = (await session.core.runtime.state(coreRunId)).status
            .status;
        }
        expect(finalCoreStatus).toBe("cancelled");
        expect(session.core.childDirectorCount).toBe(0);
      } finally {
        const close1 = session.close();
        const close2 = session.close();
        expect(close1).toBe(close2);
        await Promise.all([close1, close2]);
      }
    } finally {
      inferenceSpy.mockRestore();
      sandboxSpy.mockRestore();
    }
  });

  test("failRun() emits an error event alongside run.ended and note", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-failrun-err-"));
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId: "proj-failrun-err",
      dataDirectory,
      forwarder,
    });
    try {
      await session.project.record({
        type: "run.started",
        run: {
          runId: "agent-fail-1",
          plugin: "coder",
          action: "build",
          workflow: "coder",
          role: "coder",
          assignment: "Build app",
        },
      });
      await failRun(
        session,
        "agent-fail-1",
        "Agent agent-fail-1 (coder build)",
        "execute coder build again",
        "provider 500 error",
      );
      expect(session.run("agent-fail-1").status).toBe("failed");
      const errors = session.project
        .history()
        .filter((event) => event.type === "error");
      expect(errors).toHaveLength(1);
      expect(errors[0]?.type === "error" ? errors[0].text : "").toContain(
        "provider 500 error",
      );
      const notes = session.project
        .history()
        .filter((event) => event.type === "note");
      expect(
        notes.some(
          (event) =>
            event.type === "note" && event.text.includes("provider 500 error"),
        ),
      ).toBe(true);
    } finally {
      await session.close();
    }
  });

  test("stakeholder sign-off stays unsettled on reviewer selection and feedback until approved", async () => {
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-signoff-settle-"),
    );
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId: "proj-signoff-settle",
      dataDirectory,
      forwarder,
    });
    try {
      await session.project.record({
        type: "plan.saved",
        plan: {
          updatedAt: new Date().toISOString(),
          steps: [
            {
              id: "step-signoff",
              title: "Stakeholder sign-off",
              plugin: "stakeholder-approvals",
              action: "sign-off",
              input: {},
            },
          ],
        },
      });

      const stepStateNow = () =>
        session
          .planSteps()
          .flatMap((step) => ("steps" in step ? step.steps : [step]))
          .find((step) => step.id === "step-signoff")?.state;

      // 1. Picking reviewers does NOT settle the step.
      const q1 = await session.project.ask({
        asked: {
          plugin: "stakeholder-approvals",
          action: "sign-off",
          input: {},
        },
      });
      expect(stepStateNow()).toBe("needs_you");
      await session.answer(q1.id, {
        output: {
          chose: "reviewers",
          reviewers: [{ name: "Alice", persona: "CTO" }],
        },
      });
      expect(stepStateNow()).toBe("not_started");

      // 2. Recording feedback does NOT settle the step.
      const q2 = await session.project.ask({
        asked: {
          plugin: "stakeholder-approvals",
          action: "sign-off",
          input: {},
        },
      });
      await session.answer(q2.id, {
        output: {
          roundId: "r-1",
          packageVersion: 1,
          reviewers: [
            {
              reviewerId: "rev-1",
              name: "Alice",
              persona: "CTO",
              choice: "feedback",
              notes: "Clarify pricing",
            },
          ],
        },
      });
      expect(stepStateNow()).toBe("not_started");

      // 3. Approving settles the step.
      const q3 = await session.project.ask({
        asked: {
          plugin: "stakeholder-approvals",
          action: "sign-off",
          input: {},
        },
      });
      await session.answer(q3.id, {
        output: {
          roundId: "r-2",
          packageVersion: 2,
          reviewers: [
            {
              reviewerId: "rev-1",
              name: "Alice",
              persona: "CTO",
              choice: "approve",
            },
          ],
        },
      });
      expect(stepStateNow()).toBe("done");
    } finally {
      await session.close();
    }
  });

  test("stakeholder sign-off declines the step when skipped", async () => {
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-signoff-skip-"),
    );
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId: "proj-signoff-skip",
      dataDirectory,
      forwarder,
    });
    try {
      await session.project.record({
        type: "plan.saved",
        plan: {
          updatedAt: new Date().toISOString(),
          steps: [
            {
              id: "step-signoff",
              title: "Stakeholder sign-off",
              plugin: "stakeholder-approvals",
              action: "sign-off",
              input: {},
            },
          ],
        },
      });
      const stepStateNow = () =>
        session
          .planSteps()
          .flatMap((step) => ("steps" in step ? step.steps : [step]))
          .find((step) => step.id === "step-signoff")?.state;

      const question = await session.project.ask({
        asked: {
          plugin: "stakeholder-approvals",
          action: "sign-off",
          input: {},
        },
      });
      expect(stepStateNow()).toBe("needs_you");
      await session.answer(question.id, { output: { chose: "skip" } });
      expect(stepStateNow()).toBe("skipped");
    } finally {
      await session.close();
    }
  });

  test("a waited sign-off screen tells the coordinator what picked reviewers need, then unblocks the build once approved", async () => {
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-signoff-gate-"),
    );
    // Saved in Settings but not picked for this round, so it must not reach the coordinator.
    const savedReviewer = {
      id: "saved-1",
      name: "Casey",
      persona: "Head of Legal",
      email: "casey.unselected@example.com",
    };
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId: "proj-signoff-gate",
      dataDirectory,
      forwarder,
      pluginSettings: () =>
        Object.fromEntries(
          [...CATALOG.pluginSettings].map(([plugin, settings]) => [
            plugin,
            resolveSettings(
              settings,
              plugin === "stakeholder-approvals"
                ? { reviewers: [savedReviewer] }
                : null,
            ),
          ]),
        ),
    });
    const { project } = session;
    const executeTool = coordinatorTools(session).find(
      (tool) => tool.name === "execute",
    );
    if (executeTool === undefined) throw new Error("execute is not a tool");
    const signOff = CATALOG.action("stakeholder-approvals", "sign-off");
    const guidance = CATALOG.pluginSettings.get(
      "stakeholder-approvals",
    )?.guidance;
    if (signOff === undefined || guidance === undefined)
      throw new Error("stakeholder-approvals sign-off setup is missing");
    const cwd = session.coordinatorWorkspace;
    const startBuild = async () => {
      const ran = await executeTool.run(
        {
          plugin: "coder",
          action: "build",
          input: {
            instruction:
              "Build the app from the filed requirements, as the person asked.",
          },
        },
        { cwd },
      );
      return typeof ran === "string" ? { content: ran } : ran;
    };
    const answerOpenSignOff = async (output: Record<string, unknown>) => {
      const [open] = project.openQuestions();
      if (open === undefined) throw new Error("no sign-off screen is open");
      expect(open.asked).toMatchObject({
        plugin: "stakeholder-approvals",
        action: "sign-off",
      });
      await session.answer(open.id, { output });
    };
    const lastNote = () => {
      const note = project
        .history()
        .flatMap((event) => (event.type === "note" ? [event.text] : []))
        .at(-1);
      if (note === undefined) throw new Error("no note was recorded");
      return note;
    };
    const signOffState = () =>
      session
        .planSteps()
        .flatMap((step) => ("steps" in step ? step.steps : [step]))
        .find(
          (step) => "plugin" in step && step.plugin === "stakeholder-approvals",
        )?.state;
    try {
      // The ready-made web app plan, with its design steps skipped as in the
      // live project, and the build plan filed and approved.
      let seq = 0;
      const readySteps = readyPlanSteps(
        CATALOG,
        "build-web-app",
        () => `s-${String(++seq)}`,
      );
      if (readySteps === undefined) throw new Error("no build-web-app plan");
      const skipped = {
        by: "coordinator" as const,
        why: "Not needed for this request.",
        at: new Date().toISOString(),
      };
      await project.record({
        type: "plan.saved",
        plan: {
          updatedAt: new Date().toISOString(),
          steps: readySteps.map((step) =>
            "plugin" in step && step.plugin === "designer"
              ? { ...step, skipped }
              : step,
          ),
        },
      });
      await project.record({
        type: "following.set",
        handles: ["build-web-app"],
      });
      const buildPlan = await project.file({
        kind: "build_plan",
        title: "Build plan",
        content: "# Build plan\nSteps.",
      });
      await project.approve(buildPlan.artifactId, buildPlan.version);
      const prd = await project.file({
        kind: "product_requirements",
        title: "PRD",
        content: "# PRD\nBody.",
      });

      // Starting the build opens the waited sign-off screen instead.
      expect((await startBuild()).content).toContain(
        "Opened stakeholder-approvals sign-off",
      );

      // Picking reviewers leaves the step open, and the answer carries the
      // screen's summary and the plugin's settings guidance.
      const reviewers = [
        { name: "Danny", persona: "VP Product Eng" },
        { name: "Brian", persona: "CTO" },
      ];
      await answerOpenSignOff({ chose: "reviewers", reviewers });
      expect(signOffState()).toBe("not_started");
      const heard = lastNote();
      expect(heard).toContain(
        "The person answered the stakeholder-approvals sign-off screen",
      );
      expect(heard).toContain(signOff.description);
      expect(heard).toContain(guidance);
      expect(heard).not.toContain(savedReviewer.email);

      // The presenter files one approval package for each reviewer.
      for (const { name, persona } of reviewers) {
        const folder = join(cwd, `package-${name}`);
        await mkdir(folder, { recursive: true });
        await writeFile(join(folder, "index.html"), `<h1>For ${name}</h1>`);
        await writeFile(
          join(folder, "manifest.json"),
          JSON.stringify({
            audience: `${name} (${persona})`,
            decisionNeeded: "Approve the build plan",
            tone: "executive",
            length: "short",
            sources: [
              {
                artifactId: prd.artifactId,
                kind: "product_requirements",
                title: "PRD",
                version: prd.version,
                sha256: prd.sha256,
              },
            ],
          }),
        );
        const saved = await saveCommand(
          session,
          { operation: "save", path: folder, kind: "approval_package" },
          cwd,
        );
        expect(saved.isError).toBeUndefined();
      }
      const filed = project.artifact("approval_package")?.versions.at(-1);
      if (filed === undefined) throw new Error("no approval package was filed");
      expect(filed.version).toBeGreaterThan(0);

      // Starting the build again brings sign-off back; approving every
      // reviewer settles the step and starts the held build.
      expect((await startBuild()).content).toContain(
        "Opened stakeholder-approvals sign-off",
      );
      await answerOpenSignOff({
        roundId: "round-1",
        packageVersion: filed.version,
        reviewers: reviewers.map(({ name, persona }, index) => ({
          reviewerId: `reviewer-${String(index)}`,
          name,
          persona,
          choice: "approve",
        })),
      });
      expect(signOffState()).toBe("done");
      expect(lastNote()).not.toContain(guidance);
      expect(project.openQuestions()).toHaveLength(0);
      // The test model finishes the build quickly, so check that it started, not that it is still running.
      expect(
        project.data.runs.filter((run) => run.role === "coder"),
      ).toHaveLength(1);
    } finally {
      await session.close();
    }
  });

  test("approval_package filing refuses missing, malformed, and schema-invalid manifests without creating versions", async () => {
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-package-validate-"),
    );
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId: "proj-package-validate",
      dataDirectory,
      forwarder,
    });
    try {
      const prd = await session.project.file({
        kind: "product_requirements",
        title: "PRD",
        content: "# PRD\nBody.",
      });
      const cwd = session.coordinatorWorkspace;
      const runSave = (folderName: string) =>
        saveCommand(
          session,
          {
            operation: "save",
            path: join(cwd, folderName),
            kind: "approval_package",
          },
          cwd,
        );

      // 1. Markdown-only folder (no manifest.json) is refused.
      const markdownOnly = join(cwd, "pkg-markdown-only");
      await mkdir(markdownOnly, { recursive: true });
      await writeFile(join(markdownOnly, "notes.md"), "# Notes\n");
      const missingRes = await runSave("pkg-markdown-only");
      expect(missingRes.isError).toBe(true);
      expect(missingRes.content).toContain("manifest.json");
      expect(session.project.artifact("approval_package")).toBeUndefined();

      // 2. Malformed JSON manifest.json is refused.
      const malformed = join(cwd, "pkg-malformed");
      await mkdir(malformed, { recursive: true });
      await writeFile(join(malformed, "manifest.json"), "{not-valid-json");
      const malformedRes = await runSave("pkg-malformed");
      expect(malformedRes.isError).toBe(true);
      expect(malformedRes.content).toContain("manifest.json does not read");
      expect(session.project.artifact("approval_package")).toBeUndefined();

      // 3. Schema-invalid manifest.json (missing required fields / empty sources) is refused.
      const invalidSchema = join(cwd, "pkg-invalid-schema");
      await mkdir(invalidSchema, { recursive: true });
      await writeFile(
        join(invalidSchema, "manifest.json"),
        JSON.stringify({ audience: "CFO", sources: [] }),
      );
      const schemaRes = await runSave("pkg-invalid-schema");
      expect(schemaRes.isError).toBe(true);
      expect(schemaRes.content).toContain("manifest.json does not read");
      expect(session.project.artifact("approval_package")).toBeUndefined();

      // 4. Schema-valid manifest naming a missing source artifact or version is refused at filing time.
      const missingSource = join(cwd, "pkg-missing-source");
      await mkdir(missingSource, { recursive: true });
      await writeFile(
        join(missingSource, "manifest.json"),
        JSON.stringify({
          audience: "Alice (CTO)",
          decisionNeeded: "Approve architecture",
          tone: "executive",
          length: "short",
          sources: [
            {
              artifactId: prd.artifactId,
              kind: "product_requirements",
              title: "PRD",
              version: prd.version + 1,
              sha256: prd.sha256,
            },
          ],
        }),
      );
      const missingSourceRes = await runSave("pkg-missing-source");
      expect(missingSourceRes.isError).toBe(true);
      expect(missingSourceRes.content).toContain("is not saved");
      expect(session.project.artifact("approval_package")).toBeUndefined();

      // 5a. Valid manifest.json without index.html is refused.
      const validDir = join(cwd, "pkg-valid");
      await mkdir(validDir, { recursive: true });
      await writeFile(
        join(validDir, "manifest.json"),
        JSON.stringify({
          audience: "Alice (CTO)",
          decisionNeeded: "Approve architecture",
          tone: "executive",
          length: "short",
          sources: [
            {
              artifactId: prd.artifactId,
              kind: "product_requirements",
              title: "PRD",
              version: prd.version,
              sha256: prd.sha256,
            },
          ],
        }),
      );
      const missingIndexRes = await runSave("pkg-valid");
      expect(missingIndexRes.isError).toBe(true);
      expect(missingIndexRes.content).toContain("index.html");
      expect(session.project.artifact("approval_package")).toBeUndefined();

      // 5b. Valid manifest.json with index.html saves cleanly as v1.
      await writeFile(join(validDir, "index.html"), "<h1>Deck</h1>");
      const validRes = await runSave("pkg-valid");
      expect(validRes.isError).toBeUndefined();
      const saved = session.project.artifact("approval_package");
      expect(saved?.versions).toHaveLength(1);
      expect(saved?.versions[0]?.version).toBe(1);
    } finally {
      await session.close();
    }
  });
});

describe("Shared server-wide LocalRuntime multi-project isolation", () => {
  test("isolates onDelta, turnAbort, model, shell target, and deleteRun across concurrent projects", async () => {
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-shared-runtime-isolation-"),
    );
    tempDirs.push(dataDirectory);

    const sharedCore = openCore({ dbPath: ":memory:" });
    const commandsA: string[] = [];
    const commandsB: string[] = [];
    const targetA = {
      ...makeStubTarget(),
      exec: async (command: string) => {
        commandsA.push(command);
        return { code: 0, output: `A-out:${command}`, timedOut: false };
      },
    };
    const targetB = {
      ...makeStubTarget(),
      exec: async (command: string) => {
        commandsB.push(command);
        return { code: 0, output: `B-out:${command}`, timedOut: false };
      },
    };

    const sandboxSpy = spyOn(Session.prototype, "sandbox").mockImplementation(
      async (root) => ({
        target: root.includes("proj-shared-a") ? targetA : targetB,
        close: async () => {},
      }),
    );

    const seenModelsByProject = new Map<string, string[]>();
    let phase: "shell" | "abort" | "post-delete" = "shell";
    const shellContexts = new Map<
      string,
      Parameters<Inference["complete"]>[1]
    >();
    let enteredAbortA = false;
    let enteredAbortB = false;
    let abortedA = false;
    let abortedB = false;
    let releaseB!: () => void;
    const gateB = new Promise<void>((resolve) => {
      releaseB = resolve;
    });

    const inferenceSpy = spyOn(
      aiModule,
      "createModelInference",
    ).mockImplementation((model, options) => ({
      complete: async (input, context, signal) => {
        const projectId = context.labels?.projectId ?? "unknown";
        const list = seenModelsByProject.get(projectId) ?? [];
        list.push(model.model);
        seenModelsByProject.set(projectId, list);
        const tag = projectId === "proj-shared-a" ? "A" : "B";
        const usage = {
          input: 10,
          output: 5,
          cacheRead: 0,
          cacheWrite: 0,
          thinking: 0,
        };

        if (phase === "shell") {
          const staleContext = shellContexts.get(projectId);
          if (staleContext === undefined) {
            shellContexts.set(projectId, context);
            options?.onDelta?.(
              { type: "thinking", thinking: `plan-${tag}` },
              context,
            );
            options?.onDelta?.({ type: "text", text: `delta-${tag}` }, context);
            options?.onDelta?.({ type: "text", text: "-1" }, context);
            options?.onDelta?.(
              { type: "thinking", thinking: "-more" },
              context,
            );
            return {
              ok: true,
              output: {
                turn: {
                  role: "assistant",
                  content: [
                    {
                      type: "tool_call",
                      id: `call-${tag}-1`,
                      name: "shell",
                      arguments: { command: `echo from-${tag}` },
                    },
                  ],
                  at: new Date().toISOString(),
                },
                usage,
                stopReason: "tool-use",
              },
            };
          }
          const reply = `reply-${tag}`;
          options?.onDelta?.({ type: "text", text: "stale" }, staleContext);
          options?.onDelta?.(
            { type: "text", text: "foreign" },
            { ...context, runId: "another-run" },
          );
          options?.onDelta?.({ type: "text", text: reply }, context);
          return {
            ok: true,
            output: {
              turn: {
                role: "assistant",
                content: [{ type: "text", text: reply }],
                at: new Date().toISOString(),
              },
              usage,
              stopReason: "end",
            },
          };
        }

        if (phase === "abort") {
          if (projectId === "proj-shared-a") {
            enteredAbortA = true;
            options?.onDelta?.({ type: "text", text: "before-stop" }, context);
            await new Promise<void>((resolve) => {
              if (signal.aborted) {
                abortedA = true;
                resolve();
                return;
              }
              signal.addEventListener(
                "abort",
                () => {
                  abortedA = true;
                  resolve();
                },
                { once: true },
              );
            });
            options?.onDelta?.({ type: "text", text: "-after-stop" }, context);
            return {
              ok: false,
              error: {
                code: "aborted",
                message: "Stopped by user.",
                retryable: false,
              },
            };
          }
          enteredAbortB = true;
          const onAbortB = () => {
            abortedB = true;
          };
          signal.addEventListener("abort", onAbortB, { once: true });
          await gateB;
          signal.removeEventListener("abort", onAbortB);
          const reply = "b-survived-stop";
          options?.onDelta?.({ type: "text", text: reply }, context);
          return {
            ok: true,
            output: {
              turn: {
                role: "assistant",
                content: [{ type: "text", text: reply }],
                at: new Date().toISOString(),
              },
              usage,
              stopReason: "end",
            },
          };
        }

        // post-delete: Project B runs after Project A is closed and deleted.
        const reply = `post-delete-${tag}:${String(input.turns.length)}`;
        options?.onDelta?.({ type: "text", text: reply }, context);
        return {
          ok: true,
          output: {
            turn: {
              role: "assistant",
              content: [{ type: "text", text: reply }],
              at: new Date().toISOString(),
            },
            usage,
            stopReason: "end",
          },
        };
      },
    }));

    const access = {
      hasCredential: async () => true,
      credential: async () => undefined,
      preferences: () => ({}),
      pluginSettings: () => ({}),
      workStanding: async (): Promise<WorkStanding> => ({ admitted: true }),
    };

    const waitForTurnEnd = (session: Session) =>
      new Promise<void>((resolve) => {
        const unsub = session.project.subscribe((heard) => {
          if ("run" in heard && heard.run.type === "message.run.ended") {
            unsub();
            resolve();
          }
        });
      });

    type Delta = Extract<LiveEvent, { type: "message.delta" }>["delta"];
    const deltasA: Delta[] = [];
    const deltasB: Delta[] = [];
    let sessionA: Session | undefined;
    let sessionB: Session | undefined;

    try {
      sessionA = await Session.open("proj-shared-a", {
        projectName: () => ({ state: "named", title: "Test" }),
        dataDirectory,
        tenantId: "ws-shared",
        model: {
          provider: "openai",
          model: "model-a",
          baseURL: "https://api.openai.com/v1",
          key: "key-a",
        },
        forwarder,
        access,
        core: sharedCore,
      });
      sessionB = await Session.open("proj-shared-b", {
        projectName: () => ({ state: "named", title: "Test" }),
        dataDirectory,
        tenantId: "ws-shared",
        model: {
          provider: "openai",
          model: "model-b",
          baseURL: "https://api.openai.com/v1",
          key: "key-b",
        },
        forwarder,
        access,
        core: sharedCore,
      });

      // Both sessions share the exact same Core instance.
      expect(sessionA.core).toBe(sessionB.core);

      const collectDelta =
        (bucket: Delta[]): Parameters<Project["subscribe"]>[0] =>
        (heard) => {
          if ("run" in heard && heard.run.type === "message.delta")
            bucket.push(heard.run.delta);
        };
      const unsubA = sessionA.project.subscribe(collectDelta(deltasA));
      const unsubB = sessionB.project.subscribe(collectDelta(deltasB));

      try {
        // 1. Concurrent shell + onDelta isolation.
        const doneA1 = waitForTurnEnd(sessionA);
        const doneB1 = waitForTurnEnd(sessionB);
        await Promise.all([
          sessionA.tell("Run shell for A"),
          sessionB.tell("Run shell for B"),
        ]);
        await Promise.all([doneA1, doneB1]);

        expect(commandsA).toEqual(["echo from-A"]);
        expect(commandsB).toEqual(["echo from-B"]);
        // Each delta carries the whole turn so far; a new intent starts empty, and deltas from a
        // finished intent or another run are dropped.
        expect(deltasA).toEqual([
          { thinking: "plan-A" },
          { text: "delta-A", thinking: "plan-A" },
          { text: "delta-A-1", thinking: "plan-A" },
          { text: "delta-A-1", thinking: "plan-A-more" },
          { text: "reply-A" },
        ]);
        expect(deltasB).toEqual([
          { thinking: "plan-B" },
          { text: "delta-B", thinking: "plan-B" },
          { text: "delta-B-1", thinking: "plan-B" },
          { text: "delta-B-1", thinking: "plan-B-more" },
          { text: "reply-B" },
        ]);
        expect(seenModelsByProject.get("proj-shared-a")).toEqual([
          "model-a",
          "model-a",
        ]);
        expect(seenModelsByProject.get("proj-shared-b")).toEqual([
          "model-b",
          "model-b",
        ]);

        // 2. Concurrent turnAbort isolation: stopping A never aborts B.
        phase = "abort";
        deltasA.length = 0;
        deltasB.length = 0;
        const doneB2 = waitForTurnEnd(sessionB);
        await Promise.all([
          sessionA.tell("Slow turn A"),
          sessionB.tell("Slow turn B"),
        ]);
        for (let i = 0; i < 60; i += 1) {
          if (enteredAbortA && enteredAbortB) break;
          await Bun.sleep(10);
        }
        expect(enteredAbortA).toBe(true);
        expect(enteredAbortB).toBe(true);

        const t0 = performance.now();
        await sessionA.stop();
        expect(performance.now() - t0).toBeLessThan(500);
        expect(abortedA).toBe(true);
        expect(abortedB).toBe(false);

        releaseB();
        await doneB2;
        expect(abortedB).toBe(false);
        expect(deltasA).toEqual([{ text: "before-stop" }]);
        expect(deltasB).toEqual([{ text: "b-survived-stop" }]);
        expect(
          sessionB.project
            .history()
            .some(
              (event) =>
                event.type === "message" &&
                event.from === "builder" &&
                event.text === "b-survived-stop",
            ),
        ).toBe(true);

        // 3. Closing + natively deleting Project A leaves Project B healthy on the same LocalRuntime.
        const runsA = await sharedCore.listRunsByProject("proj-shared-a");
        expect(runsA.length).toBeGreaterThan(0);
        await sessionA.close();
        sessionA = undefined;
        for (const runId of runsA) {
          await sharedCore.deleteRun(runId);
        }
        // Deleting a missing run is a clean no-op (no-such-run).
        await sharedCore.deleteRun("run-nonexistent-noop");
        expect(await sharedCore.listRunsByProject("proj-shared-a")).toEqual([]);

        phase = "post-delete";
        const doneB3 = waitForTurnEnd(sessionB);
        await sessionB.tell("Project B continues after A deleted");
        await doneB3;
        expect(
          sessionB.project
            .history()
            .some(
              (event) =>
                event.type === "message" &&
                event.from === "builder" &&
                event.text.startsWith("post-delete-B:"),
            ),
        ).toBe(true);
      } finally {
        unsubA();
        unsubB();
      }
    } finally {
      if (sessionA) await sessionA.close();
      if (sessionB) await sessionB.close();
      await sharedCore.close();
      inferenceSpy.mockRestore();
      sandboxSpy.mockRestore();
    }
  });
});

describe("coordinator read-only app sandbox and set_plan confirmation resume", () => {
  test("mounts app/ read-only for the coordinator and commits set_plan changes only when approved via session.answer", async () => {
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-plan-confirm-"),
    );
    tempDirs.push(dataDirectory);

    let capturedReach:
      | { writable?: readonly string[]; readable?: readonly string[] }
      | undefined;
    const sandboxSpy = spyOn(Session.prototype, "sandbox").mockImplementation(
      async (_root, _tools, _workspace, reach) => {
        capturedReach = reach;
        return { target: makeStubTarget(), close: async () => {} };
      },
    );
    const inferenceSpy = spyOn(
      aiModule,
      "createModelInference",
    ).mockImplementation(() => ({
      complete: async () => {
        return {
          ok: true,
          output: {
            turn: {
              role: "assistant",
              at: new Date().toISOString(),
              content: [{ type: "text", text: "ok" }],
            },
            stopReason: "end",
            usage: {
              input: 10,
              output: 5,
              cacheRead: 0,
              cacheWrite: 0,
              thinking: 0,
            },
          },
        };
      },
    }));

    const session = await Session.open("proj-plan-confirm", {
      projectName: () => ({ state: "named", title: "Test" }),
      dataDirectory,
      tenantId: "ws-plan-confirm",
      model: {
        provider: "openai",
        model: "gpt-4o-mini",
        baseURL: "https://api.openai.com/v1",
        key: "k",
      },
      forwarder,
      access: {
        hasCredential: async () => false,
        credential: async () => undefined,
        preferences: () => ({}),
        pluginSettings: () => ({}),
        workStanding: async () => ({ admitted: true }),
      },
    });
    try {
      expect(capturedReach?.writable).toBeUndefined();
      expect(capturedReach?.readable).toContain(session.appFolder);

      await setPlanCommand(session, { plan: "build-web-app" });
      const steps = session.project.data.plan?.steps ?? [];
      expect(steps.length).toBeGreaterThan(2);
      const target = steps[1];
      if (!target) throw new Error("Expected a second plan step");

      const skipInput = steps.map((step) => ({
        ...step,
        ...(step.id === target.id
          ? { skipped: { why: "Skip for test." } }
          : {}),
      }));

      // 1. Declining keeps the active plan untouched.
      const firstPending = await setPlanCommand(session, { steps: skipInput });
      const { card: firstCardId } = PLAN_CARD.assert(firstPending.data);
      expect(session.project.openQuestions().map((q) => q.id)).toEqual([
        firstCardId,
      ]);

      await session.answer(firstCardId, {
        answers: { confirm: [PLAN_CHANGE_KEEP_LABEL] },
      });
      expect(
        session.project.data.plan?.steps.find((s) => s.id === target.id)
          ?.skipped,
      ).toBeUndefined();

      // 2. Approving commits the skip via Session.answer -> resumeQuestionAnswer.
      const secondPending = await setPlanCommand(session, { steps: skipInput });
      const { card: secondCardId } = PLAN_CARD.assert(secondPending.data);

      await session.answer(secondCardId, {
        answers: { confirm: [PLAN_CHANGE_APPROVE_LABEL] },
      });
      expect(
        session.project.data.plan?.steps.find((s) => s.id === target.id)
          ?.skipped?.why,
      ).toBe("Skip for test.");
    } finally {
      await session.close();
      inferenceSpy.mockRestore();
      sandboxSpy.mockRestore();
    }
  });
});

describe("post-stop zombie launch prevention", () => {
  test("session.stop() during spawn() before run.started or inside launch() aborts cleanly without zombie runs", async () => {
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-stop-spawn-race-"),
    );
    tempDirs.push(dataDirectory);

    let sandboxCalls = 0;
    let closedSandboxes = 0;
    let enteredChildSandbox!: () => void;
    const childSandboxEntered = new Promise<void>((resolve) => {
      enteredChildSandbox = resolve;
    });
    let releaseChildSandbox!: () => void;
    const childSandboxGate = new Promise<void>((resolve) => {
      releaseChildSandbox = resolve;
    });

    const sandboxSpy = spyOn(Session.prototype, "sandbox").mockImplementation(
      async () => {
        sandboxCalls += 1;
        if (sandboxCalls === 2) {
          enteredChildSandbox();
          await childSandboxGate;
        }
        return {
          target: makeStubTarget(),
          close: async () => {
            closedSandboxes += 1;
          },
        };
      },
    );
    const inferenceSpy = spyOn(
      aiModule,
      "createModelInference",
    ).mockImplementation(() => ({
      complete: async () => ({
        ok: true,
        output: {
          turn: {
            role: "assistant",
            at: new Date().toISOString(),
            content: [{ type: "text", text: "ok" }],
          },
          stopReason: "end",
          usage: {
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
            thinking: 0,
          },
        },
      }),
    }));

    const session = await Session.open("proj-stop-spawn-race", {
      projectName: () => ({ state: "named", title: "Test" }),
      dataDirectory,
      coreDbPath: ":memory:",
      tenantId: "ws-stop-spawn-race",
      model: {
        provider: "openai",
        model: "gpt-test",
        baseURL: "https://api.openai.com/v1",
        key: "test-key",
      },
      forwarder,
      access: {
        hasCredential: async () => true,
        credential: async () => undefined,
        preferences: () => ({}),
        pluginSettings: () => ({}),
        workStanding: async () => ({ admitted: true }),
      },
    });

    try {
      // 1. stop() completes while spawn() is still awaiting assignment() before run.started.
      let enteredAssignment!: () => void;
      const assignmentEntered = new Promise<void>((resolve) => {
        enteredAssignment = resolve;
      });
      let releaseAssignment!: () => void;
      const assignmentGate = new Promise<void>((resolve) => {
        releaseAssignment = resolve;
      });

      const earlySpawn = spawn(session, {
        workflow: "coder",
        context: {
          plugin: "coder",
          action: "build",
          values: "",
          step: undefined,
          minutes: 5,
          kind: undefined,
        },
        assignment: async () => {
          enteredAssignment();
          await assignmentGate;
          return "Build app.";
        },
      });

      await assignmentEntered;
      const epochBeforeFirstStop = session.stopEpoch;
      await session.stop();
      expect(session.stopEpoch).toBe(epochBeforeFirstStop + 1);
      expect(session.isStopping).toBe(false);
      releaseAssignment();

      let earlyError: unknown;
      try {
        await earlySpawn;
      } catch (cause) {
        earlyError = cause;
      }
      expect(earlyError).toBeInstanceOf(Error);
      expect(String(earlyError)).toContain("session_stopping");
      expect(session.project.data.runs).toHaveLength(0);
      expect(session.live.size).toBe(0);
      expect(session.activeAppWriter()).toBeUndefined();

      // 2. stop() completes while launch() is awaiting sandbox() after run.started.
      const midLaunchSpawn = spawn(session, {
        workflow: "coder",
        context: {
          plugin: "coder",
          action: "build",
          values: "",
          step: undefined,
          minutes: 5,
          kind: undefined,
        },
        assignment: () => "Build app.",
      });

      await childSandboxEntered;
      const epochBeforeSecondStop = session.stopEpoch;
      await session.stop();
      expect(session.stopEpoch).toBe(epochBeforeSecondStop + 1);
      expect(session.isStopping).toBe(false);
      releaseChildSandbox();

      let midLaunchError: unknown;
      try {
        await midLaunchSpawn;
      } catch (cause) {
        midLaunchError = cause;
      }
      expect(midLaunchError).toBeInstanceOf(Error);
      expect(String(midLaunchError)).toContain("session_stopping");
      expect(closedSandboxes).toBe(1);
      expect(session.live.size).toBe(0);
      expect(session.working()).toHaveLength(0);
      expect(session.core.childDirectorCount).toBe(0);
      expect(session.activeAppWriter()).toBeUndefined();
      expect(session.project.data.runs).toHaveLength(1);
      expect(session.project.data.runs[0]?.status).toBe("cancelled");
    } finally {
      await session.close();
      inferenceSpy.mockRestore();
      sandboxSpy.mockRestore();
    }
  });
});

describe("mid-project Questions preference refresh", () => {
  test("updates the coordinator system prompt on the next turn without duplicating Questions in rulesSection", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-prefs-turn-"));
    tempDirs.push(dataDirectory);

    let currentPrefs: BuilderPreferences = {};
    const seenPrompts: string[] = [];
    let capturedTools: Parameters<typeof coordinatorPrompt>[0] = [];

    const sandboxSpy = spyOn(Session.prototype, "sandbox").mockImplementation(
      async (_root, toolsArg) => {
        capturedTools = typeof toolsArg === "function" ? toolsArg() : toolsArg;
        return { target: makeStubTarget(), close: async () => {} };
      },
    );
    const inferenceSpy = spyOn(
      aiModule,
      "createModelInference",
    ).mockImplementation(() => ({
      complete: async (input) => {
        if (typeof input.options?.systemPrompt === "string") {
          seenPrompts.push(input.options.systemPrompt);
        }
        return {
          ok: true,
          output: {
            turn: {
              role: "assistant",
              at: new Date().toISOString(),
              content: [{ type: "text", text: "ok" }],
            },
            stopReason: "end",
            usage: {
              input: 10,
              output: 5,
              cacheRead: 0,
              cacheWrite: 0,
              thinking: 0,
            },
          },
        };
      },
    }));

    const session = await Session.open("proj-prefs-refresh", {
      projectName: () => ({ state: "named", title: "Test" }),
      dataDirectory,
      tenantId: "ws-prefs-refresh",
      model: {
        provider: "openai",
        model: "gpt-4o-mini",
        baseURL: "https://api.openai.com/v1",
        key: "k",
      },
      forwarder,
      access: {
        hasCredential: async () => false,
        credential: async () => undefined,
        preferences: () => currentPrefs,
        pluginSettings: () => ({}),
        workStanding: async () => ({ admitted: true }),
      },
    });

    try {
      await session.tell("Build a notes app");
      await session.core.waitIdle(session.project.coreRunId);
      expect(seenPrompts).toHaveLength(1);
      const [turn1Prompt] = seenPrompts;
      expect(turn1Prompt).toBe(
        coordinatorPrompt(capturedTools, {}, DEFAULT_QUESTIONS),
      );

      currentPrefs = { questions: "decide_for_me" };
      await session.tell("Continue");
      await session.core.waitIdle(session.project.coreRunId);
      expect(seenPrompts).toHaveLength(2);
      const [, turn2Prompt] = seenPrompts;
      expect(turn2Prompt).not.toBe(turn1Prompt);
      expect(turn2Prompt).toBe(
        coordinatorPrompt(capturedTools, {}, currentPrefs.questions),
      );

      expect(rulesSection([], preferenceValues(currentPrefs))).toBe("");
    } finally {
      await session.close();
      inferenceSpy.mockRestore();
      sandboxSpy.mockRestore();
    }
  });
});

describe("mid-project approval preference refresh", () => {
  test("updates systemPrompt live for askBeforeDesign and askBeforeBuild without leaking into rules or compaction", async () => {
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-approval-prefs-turn-"),
    );
    tempDirs.push(dataDirectory);

    const model: aiModule.Model = {
      provider: "openai",
      model: "gpt-4o-mini",
      baseURL: "https://api.openai.com/v1",
      key: "k",
    };
    let currentPrefs: BuilderPreferences = {};
    const seenPrompts: string[] = [];
    let capturedTools: Parameters<typeof coordinatorPrompt>[0] = [];
    let coordinatorRules: (() => string) | undefined;

    const realDefineBuilderDirector = aiModule.defineBuilderDirector;
    const directorSpy = spyOn(
      aiModule,
      "defineBuilderDirector",
    ).mockImplementation((opts) => {
      if (opts.id === "coordinator") coordinatorRules = opts.rules;
      return realDefineBuilderDirector(opts);
    });
    const sandboxSpy = spyOn(Session.prototype, "sandbox").mockImplementation(
      async (_root, toolsArg) => {
        capturedTools = typeof toolsArg === "function" ? toolsArg() : toolsArg;
        return { target: makeStubTarget(), close: async () => {} };
      },
    );
    const inferenceSpy = spyOn(
      aiModule,
      "createModelInference",
    ).mockImplementation(() => ({
      complete: async (input) => {
        if (typeof input.options?.systemPrompt === "string") {
          seenPrompts.push(input.options.systemPrompt);
        }
        return {
          ok: true,
          output: {
            turn: {
              role: "assistant",
              at: new Date().toISOString(),
              content: [{ type: "text", text: "ok" }],
            },
            stopReason: "end",
            usage: {
              input: 10,
              output: 5,
              cacheRead: 0,
              cacheWrite: 0,
              thinking: 0,
            },
          },
        };
      },
    }));

    const session = await Session.open("proj-approval-prefs-refresh", {
      projectName: () => ({ state: "named", title: "Test" }),
      dataDirectory,
      tenantId: "ws-approval-prefs-refresh",
      model,
      forwarder,
      access: {
        hasCredential: async () => false,
        credential: async () => undefined,
        preferences: () => currentPrefs,
        pluginSettings: () => ({}),
        workStanding: async () => ({ admitted: true }),
      },
    });

    try {
      expect(coordinatorRules).toBeDefined();

      await session.tell("Build a notes app");
      await session.core.waitIdle(session.project.coreRunId);
      expect(seenPrompts).toHaveLength(1);
      expect(seenPrompts[0]).toBe(
        coordinatorPrompt(capturedTools, {}, DEFAULT_QUESTIONS),
      );
      expect(coordinatorRules?.()).toBe("");

      currentPrefs = { askBeforeDesign: false, askBeforeBuild: true };
      await session.tell("Start designing");
      await session.core.waitIdle(session.project.coreRunId);
      expect(seenPrompts).toHaveLength(2);
      expect(seenPrompts[1]).not.toBe(seenPrompts[0]);
      expect(seenPrompts[1]).toBe(
        coordinatorPrompt(
          capturedTools,
          {},
          DEFAULT_QUESTIONS,
          session.facts().approvalGates,
        ),
      );
      expect(coordinatorRules?.()).toBe("");

      currentPrefs = { askBeforeDesign: true, askBeforeBuild: false };
      await session.tell("Start building");
      await session.core.waitIdle(session.project.coreRunId);
      expect(seenPrompts).toHaveLength(3);
      expect(seenPrompts[2]).not.toBe(seenPrompts[1]);
      expect(seenPrompts[2]).toBe(
        coordinatorPrompt(
          capturedTools,
          {},
          DEFAULT_QUESTIONS,
          session.facts().approvalGates,
        ),
      );
      expect(coordinatorRules?.()).toBe("");

      const compactor = aiModule.keepRecent(model, coordinatorRules);
      if (!("summarize" in compactor)) {
        throw new Error("Expected keepRecent to return a summarize compactor");
      }
      const turns = [
        {
          role: "user" as const,
          at: "2026-01-01T00:00:00.000Z",
          content: [{ type: "text" as const, text: "Build a notes app" }],
        },
        {
          role: "assistant" as const,
          at: "2026-01-01T00:00:01.000Z",
          content: [{ type: "text" as const, text: "ok" }],
        },
      ];
      const summarizeTurns = (
        input: Parameters<typeof compactor.summarize>[0],
      ) => {
        const result = compactor.summarize(input);
        if (typeof result === "string") {
          throw new Error("Expected keepRecent to return Turn[]");
        }
        return result;
      };
      const compactedOnce = summarizeTurns(turns);
      const compactedTwice = summarizeTurns(compactedOnce);
      const openingTexts = compactedTwice[0]?.content.flatMap((block) =>
        block.type === "text" ? [block.text] : [],
      );
      expect(openingTexts).toEqual(["Build a notes app"]);

      await session.project.record({
        type: "rule.added",
        rule: { id: "r-1", rule: "Use plain words", why: "person asked" },
      });
      const rulesWithCustom = coordinatorRules?.() ?? "";
      expect(rulesWithCustom).toContain(aiModule.RULES_HEADING);
      expect(rulesWithCustom).toContain("Use plain words");
      expect(rulesWithCustom).not.toContain("## Approval preferences");

      const compactedWithRuleOnce = summarizeTurns(turns);
      const compactedWithRuleTwice = summarizeTurns(compactedWithRuleOnce);
      const openingWithRuleTexts =
        compactedWithRuleTwice[0]?.content.flatMap((block) =>
          block.type === "text" ? [block.text] : [],
        ) ?? [];
      expect(
        openingWithRuleTexts.filter((text) =>
          text.startsWith(aiModule.RULES_HEADING),
        ),
      ).toHaveLength(1);
      expect(openingWithRuleTexts.join("\n")).not.toContain(
        "## Approval preferences",
      );
    } finally {
      await session.close();
      inferenceSpy.mockRestore();
      sandboxSpy.mockRestore();
      directorSpy.mockRestore();
    }
  });
});

describe("live savedModel refusal memory and missing-provider error", () => {
  test("preserves refusedByModel across live model calls and emits not-found when no provider is connected", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-live-media-"));
    tempDirs.push(dataDirectory);

    const sandboxSpy = spyOn(Session.prototype, "sandbox").mockResolvedValue({
      target: makeStubTarget(),
      close: async () => {},
    });
    const seenRefusedMaps: (Map<string, Set<string>> | undefined)[] = [];
    const seenModels: string[] = [];
    const inferenceSpy = spyOn(
      aiModule,
      "createModelInference",
    ).mockImplementation((model, opts) => {
      seenModels.push(model.model);
      seenRefusedMaps.push(opts?.refusedByModel);
      return {
        complete: async () => ({
          ok: true,
          output: {
            turn: {
              role: "assistant",
              at: new Date().toISOString(),
              content: [{ type: "text", text: "ok" }],
            },
            stopReason: "end",
            usage: {
              input: 5,
              output: 3,
              cacheRead: 0,
              cacheWrite: 0,
              thinking: 0,
            },
          },
        }),
      };
    });

    const firstModel: aiModule.Model = {
      provider: "openai",
      model: "gpt-first",
      baseURL: "https://api.openai.com/v1",
      key: "k1",
    };
    const secondModel: aiModule.Model = {
      provider: "anthropic",
      model: "claude-second",
      baseURL: "https://api.anthropic.com",
      key: "k2",
    };
    let activeModel: aiModule.Model | undefined = firstModel;
    const session = await Session.open("proj-live-media", {
      projectName: () => ({ state: "named", title: "Test" }),
      dataDirectory,
      coreDbPath: ":memory:",
      tenantId: "ws-live-media",
      model: firstModel,
      savedModel: async () => activeModel,
      forwarder,
      access: {
        hasCredential: async () => false,
        credential: async () => undefined,
        preferences: () => ({}),
        pluginSettings: () => ({}),
        workStanding: async () => ({ admitted: true }),
      },
    });

    try {
      await session.tell("Turn 1");
      await session.core.waitIdle(session.project.coreRunId);
      activeModel = secondModel;
      await session.tell("Turn 2");
      await session.core.waitIdle(session.project.coreRunId);

      expect(seenModels).toEqual(["gpt-first", "claude-second"]);
      expect(seenRefusedMaps).toHaveLength(2);
      expect(seenRefusedMaps[0]).toBeInstanceOf(Map);
      expect(seenRefusedMaps[1]).toBe(seenRefusedMaps[0]);

      activeModel = undefined;
      await session.tell("Turn 3");
      await session.core.waitIdle(session.project.coreRunId);
      const events = await session.core.runtime.events(
        session.project.coreRunId,
      );
      const recordedError = events.findLast(
        (event) => event.kind === "builder:errorRecorded",
      );
      expect(recordedError?.data).toMatchObject({
        data: { code: "not-found", message: WORDING.noModel },
      });
    } finally {
      await session.close();
      inferenceSpy.mockRestore();
      sandboxSpy.mockRestore();
    }
  });
});
