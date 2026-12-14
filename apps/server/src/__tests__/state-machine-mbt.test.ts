import { expect } from "bun:test";
import { join } from "node:path";
import { AgentClosedError } from "@intx/agent";
import type { Target } from "@corbits-builder/isolation/target";
import { CATALOG } from "../plugins/catalog.ts";
import { acquireAppWriter, activeAppWriter } from "../projects/app-verify.ts";
import { fold, type Project } from "../projects/project.ts";
import { Session } from "../projects/session.ts";
import type { Live } from "../projects/shared.ts";

export type ShadowModel = {
  closed: boolean;
  artifacts: Map<string, { kind: string; versions: Map<number, string>; approvedVersion?: number }>;
  openQuestions: Set<string>;
  answeredQuestions: Set<string>;
  activeInAppRunId: string | undefined;
};

export async function expectReject(promise: Promise<unknown>, expectedSubstring: string): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (cause) {
    caught = cause;
  }
  expect(caught).toBeInstanceOf(Error);
  expect(caught instanceof Error ? caught.message : String(caught)).toContain(expectedSubstring);
}

export function sha256(content: string): string {
  return new Bun.CryptoHasher("sha256").update(content).digest("hex");
}

function makeStubTarget(): Target {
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

/** Builds a Session using the real Session.prototype.deliver/take/stop/close/answer state machine. */
export function makeRealDeliverSession(project: Project, workspaceRoot: string): Session {
  const session = Object.create(Session.prototype) as Record<string, unknown>;
  let rejectInflight: ((reason: Error) => void) | undefined;
  let resolveInflight: ((value: { reply: string; outOfTime: boolean }) => void) | undefined;

  session["project"] = project;
  session["catalog"] = CATALOG;
  session["live"] = new Map<string, Live>();
  session["taken"] = new Set<number>();
  session["answering"] = new Set<string>();
  session["stopping"] = undefined;
  session["stopCutoffSeq"] = 0;
  session["closed"] = false;
  session["lastSentMapHash"] = "";
  session["appFolder"] = join(workspaceRoot, "app");
  session["cacheDir"] = join(workspaceRoot, ".cache");
  session["coordinatorWorkspace"] = join(workspaceRoot, "coordinator", "workspace");
  session["coordinatorTarget"] = makeStubTarget();
  session["preview"] = { close: async () => {}, state: async () => ({ state: "not_built" }) };
  session["coordinator"] = {
    send: async () =>
      new Promise<{ reply: string; outOfTime: boolean }>((resolve, reject) => {
        resolveInflight = resolve;
        rejectInflight = reject;
        setTimeout(() => {
          if (resolveInflight === resolve) {
            resolveInflight = undefined;
            rejectInflight = undefined;
            resolve({ reply: "ok", outOfTime: false });
          }
        }, 2);
      }),
    stop: async () => {
      if (rejectInflight) {
        const reject = rejectInflight;
        rejectInflight = undefined;
        resolveInflight = undefined;
        reject(new AgentClosedError());
      }
    },
  };
  session["closeCoordinator"] = async () => {};
  session["options"] = {
    dataDirectory: workspaceRoot,
    tenantId: "ws-mbt",
    model: { provider: "openai", model: "gpt-test" },
    forwarder: { grant: () => undefined },
    access: {
      preferences: () => ({}),
      pluginSettings: () => ({}),
      hasCredential: async () => true,
      workStanding: async () => ({ admitted: true }),
    },
  };
  return session as unknown as Session;
}

export async function assertStateMachineInvariants(project: Project, session: Session, shadow: ShadowModel, step: number) {
  const ctx = `step ${String(step)}`;
  const history = project.history();
  expect(history.map((e) => e.seq), `${ctx}: event seq monotonic`).toEqual(
    Array.from({ length: history.length }, (_, i) => i + 1),
  );
  const changes = project.changeLog();
  expect(changes.map((c) => c.seq), `${ctx}: change seq monotonic`).toEqual(
    Array.from({ length: changes.length }, (_, i) => i + 1),
  );
  expect(project.data, `${ctx}: fold matches live state`).toEqual(fold(changes));

  expect(project.data.artifacts.length, `${ctx}: artifact count matches shadow`).toBe(shadow.artifacts.size);
  for (const artifact of project.data.artifacts) {
    const expected = shadow.artifacts.get(artifact.artifactId);
    expect(expected, `${ctx}: artifact ${artifact.artifactId} in shadow`).toBeDefined();
    const versions = artifact.versions.map((v) => v.version);
    expect(versions, `${ctx}: versions monotonic`).toEqual(Array.from({ length: versions.length }, (_, i) => i + 1));
    for (const entry of artifact.versions) {
      const read = await project.content(artifact, entry.version);
      expect(read, `${ctx}: blob exists`).toBeDefined();
      expect(sha256(read?.content ?? ""), `${ctx}: sha256 matches`).toBe(entry.sha256);
      expect(expected?.versions.get(entry.version), `${ctx}: shadow hash matches`).toBe(entry.sha256);
    }
    if (artifact.approvedVersion !== undefined) {
      expect(artifact.versions.some((v) => v.version === artifact.approvedVersion), `${ctx}: no orphan approval`).toBe(true);
    }
    expect(artifact.approvedVersion, `${ctx}: approvedVersion matches shadow`).toBe(expected?.approvedVersion);
  }

  const answerCounts = new Map<string, number>();
  for (const event of history) {
    if (event.type === "answer") answerCounts.set(event.id, (answerCounts.get(event.id) ?? 0) + 1);
  }
  for (const [qId, count] of answerCounts) {
    expect(count, `${ctx}: single-answer ${qId}`).toBe(1);
  }
  expect(new Set(project.openQuestions().map((q) => q.id)), `${ctx}: openQuestions match shadow`).toEqual(shadow.openQuestions);

  if (shadow.closed || shadow.activeInAppRunId === undefined) {
    expect(activeAppWriter(session), `${ctx}: appWriter released`).toBeUndefined();
  }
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
  const pickedOpen = rng() < 0.8 ? pickRandom([...shadow.openQuestions], rng) : undefined;
  const targetId = pickedOpen ?? [...shadow.answeredQuestions][0] ?? "q-nonexistent";
  if (shadow.closed) {
    await expectReject(session.answer(targetId, { answers: { choice: ["Yes"] } }), "session_closed");
  } else if (shadow.openQuestions.has(targetId)) {
    await session.answer(targetId, { answers: { choice: ["Yes"] } });
    shadow.openQuestions.delete(targetId);
    shadow.answeredQuestions.add(targetId);
  } else {
    await expectReject(session.answer(targetId, { answers: { choice: ["Yes"] } }), "question_not_open");
  }
}

async function stepArtifactOps(ctx: MbtContext, roll: number) {
  const { project, shadow, rng, step } = ctx;
  const kinds = ["product_requirements", "build_plan", "file"] as const;
  if (roll < 0.62) {
    const kind = pickRandom(kinds, rng) ?? "product_requirements";
    const content = `# Step ${String(step)}\nBody ${String(Math.floor(rng() * 10000))}`;
    const filed = await project.file({ kind, title: `Doc ${kind}`, content });
    const existing = shadow.artifacts.get(filed.artifactId) ?? { kind, versions: new Map<number, string>() };
    existing.versions.set(filed.version, filed.sha256);
    shadow.artifacts.set(filed.artifactId, existing);
    return;
  }
  const ids = [...shadow.artifacts.keys()];
  if (roll < 0.74) {
    const artifactId = pickRandom(ids, rng);
    const entry = artifactId !== undefined ? shadow.artifacts.get(artifactId) : undefined;
    if (artifactId !== undefined && entry !== undefined && rng() < 0.75) {
      const version = pickRandom([...entry.versions.keys()], rng);
      if (version !== undefined) {
        await project.approve(artifactId, version, "pane");
        entry.approvedVersion = version;
      }
    } else if (artifactId !== undefined) {
      await expectReject(project.approve(artifactId, 9999, "pane"), "has no version");
    } else {
      await expectReject(project.approve("a-missing", 1, "pane"), "is not filed");
    }
    return;
  }
  const toRemove = pickRandom(ids, rng);
  if (toRemove !== undefined) {
    await project.record({ type: "artifact.removed", artifactId: toRemove });
    shadow.artifacts.delete(toRemove);
  }
}

async function stepRunAndLifecycleOps(ctx: MbtContext, roll: number) {
  const { project, session, shadow, rng, nextRunId } = ctx;
  if (roll < 0.90) {
    if (shadow.closed) return;
    if (shadow.activeInAppRunId === undefined) {
      const runId = nextRunId();
      await project.record({
        type: "run.started",
        run: { runId, plugin: "coder", action: "build", workflow: "coder.build", role: "coder", assignment: "Build." },
      });
      expect(acquireAppWriter(session, runId, "start coder build")).toBeUndefined();
      shadow.activeInAppRunId = runId;
    }
    if (rng() < 0.5 && shadow.activeInAppRunId !== undefined) {
      await session.stopRun(shadow.activeInAppRunId, { notify: false });
      shadow.activeInAppRunId = undefined;
    } else {
      await Promise.all([session.stop(), session.stop()]);
      shadow.activeInAppRunId = undefined;
    }
    return;
  }
  await session.close();
  shadow.closed = true;
  shadow.activeInAppRunId = undefined;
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
    expect(project.history().length).toBe(shadow.closed ? before : project.history().length);
    if (!shadow.closed) expect(project.history().length).toBeGreaterThanOrEqual(before + 1);
  } else if (roll < 0.22) {
    const before = project.history().length;
    await session.note(`builder note ${String(step)}`, rng() < 0.7);
    if (shadow.closed) expect(project.history().length).toBe(before);
    else expect(project.history().length).toBeGreaterThanOrEqual(before + 1);
  } else if (roll < 0.48) {
    await stepQuestionOps(ctx, roll);
  } else if (roll < 0.82) {
    await stepArtifactOps(ctx, roll);
  } else {
    await stepRunAndLifecycleOps(ctx, roll);
  }
}
