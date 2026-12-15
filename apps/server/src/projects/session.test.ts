import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as aiModule from "@corbits-builder/ai";
import {
  defineBuilderDirector,
  type RunReport,
  type RunState,
} from "@corbits-builder/ai";
import { Forwarder } from "../credentials/forward.ts";
import * as dbModule from "../db/db.ts";
import type { ProjectRecord } from "../db/store.ts";
import { failRun } from "./agent-output.ts";
import { spawn } from "./agents.ts";
import {
  acquireAppWriter,
  activeAppWriter,
  assertAppWriter,
  releaseAppWriter,
} from "./app-verify.ts";
import { inputPath } from "./input-paths.ts";
import { clearInputsCache, DESIGN_INPUTS, writeInputs } from "./inputs.ts";
import { atWork, runStateOf, stepRunStatus } from "./project-routes-helpers.ts";
import { fold, Project, unhandled } from "./project.ts";
import { Session } from "./session.ts";
import {
  assertStateMachineInvariants,
  attachRunEndInvariant,
  makeStubTarget,
  openTestSession,
  runMbtStep,
  sha256,
  type ShadowModel,
} from "./session-mbt-harness.ts";
import type { Live } from "./shared.ts";

const blobs = new Map<string, Uint8Array>();
const recordsByProject = new Map<
  string,
  { seq: number; at: string; change: unknown }[]
>();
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
    spyOn(dbModule, "readRecords").mockImplementation(
      async (projectId: string) => [...(recordsByProject.get(projectId) ?? [])],
    ),
    spyOn(dbModule, "appendRecord").mockImplementation(
      async (projectId: string, seq: number, change: unknown) => {
        if (injectedDelay) await injectedDelay();
        const list = recordsByProject.get(projectId) ?? [];
        if (list.some((row) => row.seq === seq))
          throw new Error(`duplicate record seq ${String(seq)}`);
        list.push({ seq, at: new Date().toISOString(), change });
        recordsByProject.set(projectId, list);
      },
    ),
    spyOn(dbModule, "readEvents").mockImplementation(
      async <E>(projectId: string) => [
        ...((eventsByProject.get(projectId) ?? []) as E[]),
      ],
    ),
    spyOn(dbModule, "appendEvent").mockImplementation(
      async (projectId: string, seq: number, event: unknown) => {
        const list = eventsByProject.get(projectId) ?? [];
        if (list.length + 1 !== seq)
          throw new Error(`out-of-order event seq ${String(seq)}`);
        list.push(event);
        eventsByProject.set(projectId, list);
      },
    ),
    spyOn(dbModule, "writeBlob").mockImplementation(
      async (key: string, bytes: Uint8Array) => {
        if (injectedDelay) await injectedDelay();
        blobs.set(key, new Uint8Array(bytes));
      },
    ),
    spyOn(dbModule, "readBlob").mockImplementation(
      async (key: string) =>
        blobs.get(key) as Uint8Array<ArrayBuffer> | undefined,
    ),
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

async function waitForSend(
  sendCount: () => number,
  expectedMin: number,
): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    if (sendCount() >= expectedMin) return;
    await Bun.sleep(5);
  }
}

async function runStopRaceTrial(
  session: Session,
  sendCount: () => number,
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
  const stubReport: RunReport = {
    runId: `core-${runId}`,
    status: "running",
    output: undefined,
    reply: "ok",
    gates: [],
    state: {} as RunState,
  };
  const live: Live = {
    record: session.run(runId),
    agent: {
      runId: `core-${runId}`,
      director: defineBuilderDirector({
        id: runId,
        systemPrompt: "test",
        model: session.options.model,
      }),
      onDelta: () => () => {},
      send: async () => ({ reply: "ok", outOfTime: false, report: stubReport }),
      answer: async () => stubReport,
      cancel: async () => {},
      state: async () => {
        throw new Error("unused");
      },
      events: async () => [],
      usage: async () => ({
        total: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          thinking: 0,
        },
        bySource: [],
        view: {
          bySource: [],
          inferences: 0,
          attempts: 0,
          assistantTurns: 0,
          cycleTurns: 0,
          resting: true,
        },
      }),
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
  await Promise.all([
    session.stopRun(runId, { notify: true }),
    live.close(),
    simulatedCompletion,
  ]);
  await waitForSend(sendCount, beforeDeliver + 1);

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
    injectedDelay = () => Bun.sleep(Math.floor(rng() * 6));
    const project = await Project.open("proj-file-race", "/tmp/proj-file-race");
    const kinds = [
      "product_requirements",
      "build_plan",
      "design_option",
    ] as const;

    const batch = Array.from({ length: 24 }, (_, idx) => {
      const kind =
        kinds[Math.floor(rng() * kinds.length)] ?? "product_requirements";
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

    const changeSeqs = project.changeLog().map((entry) => entry.seq);
    expect(changeSeqs).toEqual(
      Array.from({ length: changeSeqs.length }, (_, i) => i + 1),
    );
    expect(project.data).toEqual(fold(project.changeLog()));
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
      expect(activeAppWriter(session)).toBeUndefined();
      expect(
        acquireAppWriter(session, "agent-1", "start coder build"),
      ).toBeUndefined();
      expect(activeAppWriter(session)).toBe("agent-1");
      expect(
        acquireAppWriter(session, "agent-2", "start coder change"),
      ).toContain("agent-1");
      expect(() =>
        assertAppWriter(session, "agent-2", "start coder change"),
      ).toThrow("agent-1");

      releaseAppWriter(session, "agent-2");
      expect(
        acquireAppWriter(session, "agent-3", "start coder change"),
      ).toContain("agent-1");

      releaseAppWriter(session, "agent-1");
      expect(activeAppWriter(session)).toBeUndefined();
      expect(
        acquireAppWriter(session, "agent-2", "start coder change"),
      ).toBeUndefined();
      releaseAppWriter(session, "agent-2");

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
      expect(activeAppWriter(session)).toBe("agent-running-1");
      expect(
        acquireAppWriter(session, "agent-2", "start coder change"),
      ).toContain("agent-running-1");
    } finally {
      await session.close();
    }
  });
});

describe("stopRun wake-up liveness and stop/close guards", () => {
  test("wakes coordinator, keeps close idempotent, and cancelled run never emits done", async () => {
    const rng = mulberry32(987654321);
    injectedDelay = () => Bun.sleep(Math.floor(rng() * 4));
    const dataDirectory = await mkdtemp(
      join(tmpdir(), "builder-stop-liveness-"),
    );
    tempDirs.push(dataDirectory);
    const { session, sendCount } = await openTestSession({
      projectId: "proj-stop-liveness",
      dataDirectory,
      forwarder,
      delayMs: 2,
    });
    const { project } = session;

    for (let trial = 0; trial < 8; trial += 1) {
      await runStopRaceTrial(session, sendCount, rng, trial);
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
          call: {
            plugin: "coder",
            action: "build",
            input: { instruction: "Build app" },
          },
        },
      });

      await session.answer(asked.id, { answers: { q1: ["Yes"] } });
      await waitForSend(sendCount, 1);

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

      let opened = await openTestSession({
        projectId,
        dataDirectory,
        forwarder,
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
        if (
          !("run" in heard) ||
          typeof heard.run !== "object" ||
          heard.run === null
        )
          return;
        if ((heard.run as { type?: unknown }).type !== "message.run.ended")
          return;
        observed.push({
          atWork: atWork(session),
          runState: runStateOf(session),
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
          if (
            "run" in heard &&
            typeof heard.run === "object" &&
            heard.run !== null
          ) {
            if ((heard.run as { type?: unknown }).type === "message.run.ended")
              secondDone();
          }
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

  test("runStateOf and stepRunStatus agree across active specialist, idle, and open question states", async () => {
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
      expect(runStateOf(session)).toBe("idle");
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
      expect(runStateOf(session)).toBe("working");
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
      expect(runStateOf(session)).toBe("idle");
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
      expect(runStateOf(session)).toBe("question");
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
              if (
                "run" in heard &&
                typeof heard.run === "object" &&
                heard.run !== null &&
                (heard.run as { type?: unknown }).type === "message.run.ended"
              ) {
                unsub();
                resolve();
              }
            });
          });

        const firstDone = waitTurnEnd();
        await session.tell("Remember the codeword: saffron");
        await firstDone;
        const firstRunId = session.project.data.values["core.coordinatorRunId"];
        expect(typeof firstRunId).toBe("string");

        // Stop while completely idle; must NOT queue input.cancel into Core.
        await session.stop();

        const secondDone = waitTurnEnd();
        await session.tell("What was the codeword?");
        await secondDone;
        const secondRunId =
          session.project.data.values["core.coordinatorRunId"];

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
        let finalCoreStatus = (await session.coreRuntime.state(coreRunId))
          .status.status;
        for (let i = 0; i < 40 && finalCoreStatus !== "cancelled"; i += 1) {
          await Bun.sleep(10);
          finalCoreStatus = (await session.coreRuntime.state(coreRunId)).status
            .status;
        }
        expect(finalCoreStatus).toBe("cancelled");
      } finally {
        await session.close();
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
});
