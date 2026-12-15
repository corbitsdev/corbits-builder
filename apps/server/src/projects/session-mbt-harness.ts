import { expect, spyOn } from "bun:test";
import * as aiModule from "@corbits-builder/ai";
import {
  AgentClosedError,
  type BuilderAgent,
  type BuilderSendResult,
  type RunReport,
  type RunState,
} from "@corbits-builder/ai";
import type { Target } from "@corbits-builder/isolation/target";
import type { WorkStanding } from "@corbits-builder/schemas/plugin-settings";
import type { Forwarder } from "../credentials/forward.ts";
import type { ProjectRecord } from "../db/store.ts";
import { acquireAppWriter, activeAppWriter } from "./app-verify.ts";
import { atWork, runStateOf, stepRunStatus } from "./project-routes-helpers.ts";
import { fold, unhandled, type Project } from "./project.ts";
import { Session } from "./session.ts";

export type ShadowModel = {
  closed: boolean;
  artifacts: Map<
    string,
    { kind: string; versions: Map<number, string>; approvedVersion?: number }
  >;
  openQuestions: Set<string>;
  answeredQuestions: Set<string>;
  activeInAppRunId: string | undefined;
  runEndViolations: string[];
};

const ACTIVE_PROJECT_RECORD: ProjectRecord = {
  projectId: "proj-mbt",
  tenantId: "ws-session-test",
  title: "MBT Project",
  status: "active",
  shippedAt: null,
  profile: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** Observes live run events and records any violation where message.run.ended fires before inputs are handled. */
export function attachRunEndInvariant(
  session: Session,
  violations: string[],
): () => void {
  let startedSeq = 0;
  return session.project.subscribe((heard) => {
    if (
      !("run" in heard) ||
      typeof heard.run !== "object" ||
      heard.run === null
    )
      return;
    const eventType = (heard.run as { type?: unknown }).type;
    if (eventType === "message.run.started") {
      startedSeq = session.project.history().at(-1)?.seq ?? 0;
      return;
    }
    if (eventType !== "message.run.ended" || session.isClosed) return;
    const history = session.project.history();
    const stillUnhandled = unhandled(history);
    const stale = stillUnhandled.filter((input) => input.seq <= startedSeq);
    if (stale.length > 0) {
      violations.push(
        `message.run.ended fired with stale unhandled inputs: ${stale.map((i) => i.seq).join(",")}`,
      );
    }
    const hasNewerInput = stillUnhandled.some(
      (input) => input.seq > startedSeq,
    );
    if (!hasNewerInput && session.working().length === 0 && atWork(session)) {
      violations.push(
        "message.run.ended fired while atWork(session) was still true",
      );
    }
  });
}

export async function expectReject(
  promise: Promise<unknown>,
  expectedSubstring: string,
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (cause) {
    caught = cause;
  }
  expect(caught).toBeInstanceOf(Error);
  expect(caught instanceof Error ? caught.message : String(caught)).toContain(
    expectedSubstring,
  );
}

export function sha256(content: string): string {
  return new Bun.CryptoHasher("sha256").update(content).digest("hex");
}

export function makeStubTarget(): Target {
  return {
    paths: {
      workspace: "/tmp/w",
      home: "/tmp/h",
      bin: "/tmp/b",
      state: "/tmp/s",
      socket: "/tmp/s.sock",
    },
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

export async function openTestSession(options: {
  projectId: string;
  dataDirectory: string;
  forwarder: Forwarder;
  workStanding?: () => Promise<WorkStanding>;
  delayMs?: number;
}): Promise<{ session: Session; sendCount: () => number }> {
  let sends = 0;
  let rejectInflight: ((reason: Error) => void) | undefined;
  let resolveInflight: ((value: BuilderSendResult) => void) | undefined;
  const delayMs = options.delayMs ?? 2;
  const stubReport: RunReport = {
    runId: "core-run-test",
    status: "running",
    output: undefined,
    reply: "ok",
    gates: [],
    state: {} as RunState,
  };

  const sandboxSpy = spyOn(Session.prototype, "sandbox").mockResolvedValue({
    target: makeStubTarget(),
    close: async () => {},
  });
  const agentSpy = spyOn(aiModule, "createBuilderAgent").mockImplementation(
    (agentOptions): BuilderAgent => {
      const cancelInflight = () => {
        if (rejectInflight) {
          const reject = rejectInflight;
          rejectInflight = undefined;
          resolveInflight = undefined;
          reject(new AgentClosedError());
        }
      };
      return {
        runId: "core-run-test",
        director: aiModule.defineBuilderDirector({
          id: agentOptions.id,
          systemPrompt: agentOptions.systemPrompt,
          model: agentOptions.model,
        }),
        onDelta: () => () => {},
        send: async () => {
          sends += 1;
          return new Promise<BuilderSendResult>((resolve, reject) => {
            resolveInflight = resolve;
            rejectInflight = reject;
            setTimeout(() => {
              if (resolveInflight === resolve) {
                resolveInflight = undefined;
                rejectInflight = undefined;
                resolve({ reply: "ok", outOfTime: false, report: stubReport });
              }
            }, delayMs);
          });
        },
        answer: async () => stubReport,
        cancel: async () => {
          cancelInflight();
        },
        state: async () => {
          throw new Error("unused in harness");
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
        close: async () => {
          cancelInflight();
        },
      };
    },
  );

  try {
    const session = await Session.open(options.projectId, {
      dataDirectory: options.dataDirectory,
      coreDbPath: ":memory:",
      tenantId: "ws-session-test",
      model: {
        provider: "openai",
        model: "gpt-test",
        baseURL: "https://api.openai.com/v1",
        key: "test-key",
      },
      forwarder: options.forwarder,
      access: {
        hasCredential: async () => true,
        credential: async () => undefined,
        preferences: () => ({}),
        pluginSettings: () => ({}),
        workStanding:
          options.workStanding ?? (async () => ({ admitted: true })),
      },
    });
    return { session, sendCount: () => sends };
  } finally {
    sandboxSpy.mockRestore();
    agentSpy.mockRestore();
  }
}

export async function assertStateMachineInvariants(
  project: Project,
  session: Session,
  shadow: ShadowModel,
  step: number,
) {
  const ctx = `step ${String(step)}`;
  const history = project.history();
  expect(
    history.map((e) => e.seq),
    `${ctx}: event seq monotonic`,
  ).toEqual(Array.from({ length: history.length }, (_, i) => i + 1));
  const changes = project.changeLog();
  expect(
    changes.map((c) => c.seq),
    `${ctx}: change seq monotonic`,
  ).toEqual(Array.from({ length: changes.length }, (_, i) => i + 1));
  expect(project.data, `${ctx}: fold matches live state`).toEqual(
    fold(changes),
  );

  expect(
    project.data.artifacts.length,
    `${ctx}: artifact count matches shadow`,
  ).toBe(shadow.artifacts.size);
  for (const artifact of project.data.artifacts) {
    const expected = shadow.artifacts.get(artifact.artifactId);
    expect(
      expected,
      `${ctx}: artifact ${artifact.artifactId} in shadow`,
    ).toBeDefined();
    const versions = artifact.versions.map((v) => v.version);
    expect(versions, `${ctx}: versions monotonic`).toEqual(
      Array.from({ length: versions.length }, (_, i) => i + 1),
    );
    for (const entry of artifact.versions) {
      const read = await project.content(artifact, entry.version);
      expect(read, `${ctx}: blob exists`).toBeDefined();
      expect(sha256(read?.content ?? ""), `${ctx}: sha256 matches`).toBe(
        entry.sha256,
      );
      expect(
        expected?.versions.get(entry.version),
        `${ctx}: shadow hash matches`,
      ).toBe(entry.sha256);
    }
    expect(
      artifact.approvedVersion === undefined ||
        artifact.versions.some((v) => v.version === artifact.approvedVersion),
      `${ctx}: no orphan approval`,
    ).toBe(true);
    expect(
      artifact.approvedVersion,
      `${ctx}: approvedVersion matches shadow`,
    ).toBe(expected?.approvedVersion);
  }

  const answerCounts = new Map<string, number>();
  for (const event of history) {
    if (event.type === "answer")
      answerCounts.set(event.id, (answerCounts.get(event.id) ?? 0) + 1);
  }
  for (const [qId, count] of answerCounts) {
    expect(count, `${ctx}: single-answer ${qId}`).toBe(1);
  }
  expect(
    new Set(project.openQuestions().map((q) => q.id)),
    `${ctx}: openQuestions match shadow`,
  ).toEqual(shadow.openQuestions);

  const expectedWriter = shadow.closed ? undefined : shadow.activeInAppRunId;
  expect(activeAppWriter(session), `${ctx}: appWriter matches shadow`).toBe(
    expectedWriter,
  );

  expect(
    shadow.runEndViolations,
    `${ctx}: zero message.run.ended race violations`,
  ).toEqual([]);

  if (shadow.closed) return;
  const runState = runStateOf(session);
  const stepState = stepRunStatus(
    ACTIVE_PROJECT_RECORD,
    history,
    session.working().length,
  ).status;
  const allowedRunStates =
    session.working().length > 0
      ? ["working"]
      : ["idle", "working", "question"];
  expect(
    allowedRunStates,
    `${ctx}: runState agrees with active specialist count`,
  ).toContain(runState);
  const allowedStepStates =
    runState === "working"
      ? ["running"]
      : runState === "question"
        ? ["waiting", "failed"]
        : ["idle", "failed"];
  expect(
    allowedStepStates,
    `${ctx}: ${runState} runState agrees with steps`,
  ).toContain(stepState);
}

function pickRandom<T>(items: readonly T[], rng: () => number): T | undefined {
  if (items.length === 0) return undefined;
  return items[Math.floor(rng() * items.length)];
}

export type MbtContext = {
  project: Project;
  session: Session;
  shadow: ShadowModel;
  rng: () => number;
  step: number;
  nextRunId: () => string;
  reopen: () => Promise<void>;
};

async function stepQuestionOps(ctx: MbtContext, roll: number) {
  const { project, session, shadow, rng, step } = ctx;
  if (roll < 0.34) {
    const asked = await project.ask({
      asked: {
        questions: [
          {
            id: `q-${String(step)}`,
            header: "Choice",
            question: `Question ${String(step)}?`,
            options: [{ label: "Yes", description: "Proceed" }],
            multiple: false,
            custom: true,
          },
        ],
      },
    });
    shadow.openQuestions.add(asked.id);
    return;
  }
  const pickedOpen =
    rng() < 0.8 ? pickRandom([...shadow.openQuestions], rng) : undefined;
  const targetId =
    pickedOpen ?? [...shadow.answeredQuestions][0] ?? "q-nonexistent";
  if (shadow.closed) {
    await expectReject(
      session.answer(targetId, { answers: { choice: ["Yes"] } }),
      "session_closed",
    );
  } else if (shadow.openQuestions.has(targetId)) {
    await session.answer(targetId, { answers: { choice: ["Yes"] } });
    shadow.openQuestions.delete(targetId);
    shadow.answeredQuestions.add(targetId);
  } else {
    await expectReject(
      session.answer(targetId, { answers: { choice: ["Yes"] } }),
      "question_not_open",
    );
  }
}

async function stepArtifactOps(ctx: MbtContext, roll: number) {
  const { project, shadow, rng, step } = ctx;
  const kinds = ["product_requirements", "build_plan", "file"] as const;
  if (roll < 0.62) {
    const kind = pickRandom(kinds, rng) ?? "product_requirements";
    const content = `# Step ${String(step)}\nBody ${String(Math.floor(rng() * 10000))}`;
    const filed = await project.file({ kind, title: `Doc ${kind}`, content });
    const existing = shadow.artifacts.get(filed.artifactId) ?? {
      kind,
      versions: new Map<number, string>(),
    };
    existing.versions.set(filed.version, filed.sha256);
    shadow.artifacts.set(filed.artifactId, existing);
    return;
  }
  const ids = [...shadow.artifacts.keys()];
  if (roll < 0.74) {
    const artifactId = pickRandom(ids, rng);
    const entry =
      artifactId !== undefined ? shadow.artifacts.get(artifactId) : undefined;
    if (artifactId !== undefined && entry !== undefined && rng() < 0.75) {
      const version = pickRandom([...entry.versions.keys()], rng);
      if (version !== undefined) {
        await project.approve(artifactId, version, "pane");
        entry.approvedVersion = version;
      }
    } else if (artifactId !== undefined) {
      await expectReject(
        project.approve(artifactId, 9999, "pane"),
        "has no version",
      );
    } else {
      await expectReject(
        project.approve("a-missing", 1, "pane"),
        "is not filed",
      );
    }
    return;
  }
  const toRemove = pickRandom(ids, rng);
  if (toRemove !== undefined) {
    await project.record({ type: "artifact.removed", artifactId: toRemove });
    shadow.artifacts.delete(toRemove);
  }
}

async function startInAppRun(ctx: MbtContext): Promise<string> {
  const { project, session, shadow, nextRunId } = ctx;
  const runId = nextRunId();
  await project.record({
    type: "run.started",
    run: {
      runId,
      plugin: "coder",
      action: "build",
      workflow: "coder",
      role: "coder",
      assignment: "Build.",
    },
  });
  expect(acquireAppWriter(session, runId, "start coder build")).toBeUndefined();
  shadow.activeInAppRunId = runId;
  return runId;
}

async function stopSingleRun(ctx: MbtContext, runId: string): Promise<void> {
  const { session, shadow } = ctx;
  await session.stopRun(runId, { notify: false });
  shadow.activeInAppRunId = undefined;
  expect(activeAppWriter(session)).toBeUndefined();
}

async function stopAllRuns(ctx: MbtContext): Promise<void> {
  const { session, shadow } = ctx;
  const t0 = performance.now();
  await Promise.all([session.stop(), session.stop()]);
  const elapsedMs = performance.now() - t0;
  shadow.activeInAppRunId = undefined;
  expect(elapsedMs).toBeLessThan(500);
  expect(session.working()).toHaveLength(0);
  expect(atWork(session)).toBe(false);
}

async function stepRunAndLifecycleOps(ctx: MbtContext, roll: number) {
  const { session, shadow, rng } = ctx;
  if (roll >= 0.9) {
    await session.close();
    shadow.closed = true;
    shadow.activeInAppRunId = undefined;
    return;
  }
  if (shadow.closed) return;
  const runId = shadow.activeInAppRunId ?? (await startInAppRun(ctx));
  if (rng() < 0.5) {
    await stopSingleRun(ctx, runId);
  } else {
    await stopAllRuns(ctx);
  }
}

function assertHistoryUnchanged(before: number, after: number): void {
  expect(after).toBe(before);
}

function assertHistoryGrew(before: number, after: number): void {
  expect(after).toBeGreaterThanOrEqual(before + 1);
}

export async function runMbtStep(ctx: MbtContext): Promise<void> {
  const { project, session, shadow, rng, step, reopen } = ctx;
  const roll = rng();
  if (shadow.closed && roll < 0.45) {
    await reopen();
    return;
  }
  if (roll < 0.12) {
    const before = project.history().length;
    await session.tell(`user message ${String(step)}`);
    if (shadow.closed) assertHistoryUnchanged(before, project.history().length);
    else assertHistoryGrew(before, project.history().length);
  } else if (roll < 0.22) {
    const before = project.history().length;
    await session.note(`builder note ${String(step)}`, rng() < 0.7);
    if (shadow.closed) assertHistoryUnchanged(before, project.history().length);
    else assertHistoryGrew(before, project.history().length);
  } else if (roll < 0.48) {
    await stepQuestionOps(ctx, roll);
  } else if (roll < 0.82) {
    await stepArtifactOps(ctx, roll);
  } else {
    await stepRunAndLifecycleOps(ctx, roll);
  }
}
