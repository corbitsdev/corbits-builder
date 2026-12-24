import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRoutedShellTool, type Tool } from "@corbits-builder/ai";
import type { WorkOrigin } from "@corbits-builder/plugin";
import {
  defineDirector,
  isFailed,
  runtime,
  type Runtime,
} from "@corbits-experimental/core";
import { createCryptoWebcrypto } from "@corbits-experimental/core-adapter-crypto-webcrypto";
import { sqlite } from "@corbits-experimental/core/sqlite";
import {
  moduleFold,
  type Access,
  type BytesReader,
  type Cause,
  type Command,
  type Crypto,
  type Director,
  type Event,
  type GateAnswer,
  type GateRef,
  type Inference,
  type Isolation,
  type NewInput,
  type RunState,
  type RunStatus,
  type Secrets,
  type SpillOptions,
  type Tools,
} from "@corbits-experimental/core-protocol";
import type { Vault } from "../credentials/vault.ts";
import { openSqliteDatabase } from "../db/db.ts";
import { defaultDataDirectory } from "../db/environment.ts";
import type {
  ProjectEvent,
  Question,
  Stamped,
} from "../projects/project-types.ts";
import type { Attachment } from "./attachment.ts";
import { createProjectDirector } from "./project-director.ts";
import {
  classifyCoreEvent,
  openQuestionsFromGates,
  projectCoreEvents,
  type ProjectCoreWatchEvent,
} from "./project-log.ts";
import {
  activeTurnOriginsOf,
  builderModule,
  emptyBuilderModuleState,
  type BuilderModuleState,
} from "./project-module.ts";
import { runLog, type RunLog } from "./run-diagnostics.ts";
import { createVaultSecrets } from "./secrets.ts";

export { totalUsage } from "@corbits-experimental/core-protocol";
export type { Access } from "@corbits-experimental/core-protocol";
export { createProjectDirector } from "./project-director.ts";
export type { CoreRunDiagnostics, RunLog } from "./run-diagnostics.ts";
export type { ProjectCoreWatchEvent } from "./project-log.ts";
export {
  builderModule,
  emptyBuilderModuleState,
  type BuilderModuleState,
} from "./project-module.ts";

export interface ProjectRuntimeBinding {
  readonly coordinatorDirector: Director;
  readonly shellTool: Tool;
  readonly inference: Inference;
}

export interface ChildDirectorBinding {
  readonly director: Director;
  readonly shellTool: Tool;
  readonly isClosing?: () => boolean;
}

export interface ChildRunStatus {
  readonly runId: string;
  readonly status: RunStatus;
  readonly cycleTurns: number;
}

export interface EnsureProjectRunOptions {
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly principal: string | undefined;
  readonly existingRunId?: string;
  readonly labels?: Readonly<Record<string, string>>;
  readonly director?: Director;
}

export interface ProjectSnapshot {
  readonly state: BuilderModuleState;
  readonly turnOrigins: readonly WorkOrigin[];
  readonly log: Stamped<ProjectEvent>[];
  readonly openQuestions: readonly Question[];
  readonly head: number;
}

export interface OpenCoreOptions {
  readonly dbPath?: string;
  readonly dataDirectory?: string;
  readonly vault?: Vault;
  readonly tenantId?: string;
  readonly crypto?: Crypto;
  readonly secrets?: Secrets;
  readonly access?: Access;
  readonly inference?: Inference;
  readonly tools?: Tools;
  readonly isolation?: Isolation;
  readonly directors?: readonly Director[];
  readonly executorId?: string;
  readonly spill?: SpillOptions;
}

/** Core's runtime, and beside it what the projects read by a run's id. */
type CoreRuntime = Runtime & {
  bytes(runId: string): BytesReader;
  state(runId: string): Promise<RunState>;
};

export interface Core {
  readonly runtime: CoreRuntime;
  readonly crypto: Crypto;
  readonly coordinatorDirector: Director;
  readonly childDirector: Director;
  readonly projectDirector: Director;
  readonly childDirectorCount: number;
  ensureProjectRun(
    projectId: string,
    options: EnsureProjectRunOptions,
  ): Promise<string>;
  findProjectRun(projectId: string): Promise<string | undefined>;
  commitInput(runId: string, input: NewInput): Promise<Event>;
  readSnapshot(runId: string): Promise<ProjectSnapshot>;
  readSnapshotByProject(projectId: string): Promise<ProjectSnapshot>;
  answerGate(gate: GateRef, answer: GateAnswer): Promise<void>;
  pushMessage(
    runId: string,
    content: string,
    contextPrefix?: string,
    attachments?: readonly Attachment[],
  ): Promise<{ seq: number; at: string }>;
  stopTurn(runId: string, reason?: string): Promise<void>;
  watch(
    runId: string,
    afterSeq: number,
    onEvent: (event: ProjectCoreWatchEvent) => void,
  ): () => void;
  /** Drives the run until it rests, also one that nobody was at, and comes back then. */
  waitIdle(runId: string): Promise<void>;
  registerProject(projectId: string, binding: ProjectRuntimeBinding): void;
  unregisterProject(projectId: string): void;
  registerChild(key: string, binding: ChildDirectorBinding): void;
  unregisterChild(key: string, binding?: ChildDirectorBinding): void;
  readChildStatus(childRunId: string): Promise<ChildRunStatus | undefined>;
  cancelChild(childRunId: string, reason?: string): Promise<void>;
  listRunsByProject(projectId: string): Promise<readonly string[]>;
  /** Each run of the project, the coordinator's and every child's, with its whole log read out. */
  readRunLogs(projectId: string): Promise<readonly RunLog[]>;
  deleteRun(runId: string): Promise<void>;
  close(): Promise<void>;
}

/** The Corbits Core version installed beside the server, as its protocol package names it. */
export function coreVersion(): string {
  // Read beside the entry point: the package's exports do not offer its package.json.
  const entry = Bun.resolveSync(
    "@corbits-experimental/core-protocol",
    import.meta.dir,
  );
  return (
    JSON.parse(
      readFileSync(join(dirname(entry), "..", "package.json"), "utf8"),
    ) as { version: string }
  ).version;
}

const DEFAULT_EXECUTOR_ID = "builder-local";
const projectFold = moduleFold([builderModule]);

function isAsyncDisposable(value: unknown): value is AsyncDisposable {
  return (
    typeof value === "object" &&
    value !== null &&
    Symbol.asyncDispose in value &&
    typeof value[Symbol.asyncDispose] === "function"
  );
}

function isAbortedOutcome(cause: Cause): boolean {
  return (
    cause.type === "outcome" &&
    !cause.event.data.result.ok &&
    cause.event.data.result.error.code === "aborted"
  );
}

function snapshotFromEvents(events: readonly Event[]): ProjectSnapshot {
  const runState = projectFold.fold(events);
  const state = builderModule.read(runState);
  return {
    state,
    turnOrigins: activeTurnOriginsOf(state, runState),
    log: projectCoreEvents(events),
    openQuestions: openQuestionsFromGates(runState.gates),
    head: events.at(-1)?.seq ?? 0,
  };
}

function emptySnapshot(): ProjectSnapshot {
  return {
    state: emptyBuilderModuleState(),
    turnOrigins: [],
    log: [],
    openQuestions: [],
    head: 0,
  };
}

function closedDirectorCommands(
  cause: Cause,
  code: string,
  message: string,
): Command[] {
  if (cause.type === "input" && cause.event.kind === "input.cancel") return [];
  if (isAbortedOutcome(cause)) return [];
  return [{ type: "fail", error: { code, message, retryable: false } }];
}

/** Opens Core's durable SQLite runtime (`core.db`) with WAL mode and all four SQLite storage ports. */
export function openCore(options: OpenCoreOptions = {}): Core {
  const dbPath =
    options.dbPath ??
    join(options.dataDirectory ?? defaultDataDirectory(), "core.db");
  const coreDb = openSqliteDatabase(dbPath);
  const crypto = options.crypto ?? createCryptoWebcrypto();
  const projects = new Map<string, ProjectRuntimeBinding>();
  const childDirectors = new Map<string, ChildDirectorBinding>();
  const ensuringRuns = new Map<string, Promise<string>>();
  const closeAbort = new AbortController();
  let closePromise: Promise<void> | undefined;

  const coordinatorDirector = defineDirector({
    id: "coordinator",
    tools: [
      createRoutedShellTool((ctx) =>
        ctx.labels?.projectId
          ? projects.get(ctx.labels.projectId)?.shellTool
          : undefined,
      ),
    ],
    decide(state, cause) {
      const projectId = state.status.labels?.projectId;
      const binding = projectId ? projects.get(projectId) : undefined;
      return binding
        ? binding.coordinatorDirector.decide(state, cause)
        : closedDirectorCommands(
            cause,
            "session-closed",
            "Project session is closed.",
          );
    },
  });

  const childDirector = defineDirector({
    id: "child-director",
    tools: [
      createRoutedShellTool(
        (ctx) =>
          childDirectors.get(ctx.labels?.childKey ?? ctx.runId)?.shellTool,
      ),
    ],
    decide(state, cause) {
      const key = state.status.labels?.childKey ?? state.status.runId;
      const binding = key ? childDirectors.get(key) : undefined;
      if (!binding) {
        return closedDirectorCommands(
          cause,
          "child-closed",
          "Child director run is closed.",
        );
      }
      if (
        binding.isClosing?.() &&
        isAbortedOutcome(cause) &&
        cause.type === "outcome" &&
        (cause.event.kind === "outcome.inference.complete" ||
          cause.event.kind === "outcome.tools.list")
      ) {
        return [];
      }
      return binding.director.decide(state, cause);
    },
  });

  const projectDirector = createProjectDirector(coordinatorDirector);

  const routedInference: Inference = {
    async complete(input, ctx, signal) {
      const binding = ctx.labels?.projectId
        ? projects.get(ctx.labels.projectId)
        : undefined;
      if (!binding) {
        return {
          ok: false,
          error: {
            code: "aborted",
            message: "Project session is closed.",
            retryable: false,
          },
        };
      }
      return binding.inference.complete(input, ctx, signal);
    },
  };

  const stores = sqlite(coreDb);
  const secrets =
    options.secrets ??
    (options.vault
      ? createVaultSecrets({
          vault: options.vault,
          crypto,
          ...(options.tenantId !== undefined
            ? { tenantId: options.tenantId }
            : {}),
        })
      : undefined);

  const customDirectors = options.directors ?? [];
  const customRefs = new Set(customDirectors.map((d) => d.ref));
  const opened = runtime({
    stores,
    uses: [
      ...[coordinatorDirector, childDirector, projectDirector].filter(
        (d) => !customRefs.has(d.ref),
      ),
      ...customDirectors,
    ],
    inference: options.inference ?? routedInference,
    ...(options.access ? { access: options.access } : {}),
    adapters: {
      ...(secrets ? { secrets } : {}),
      ...(options.tools ? { tools: options.tools } : {}),
      ...(options.isolation ? { isolation: options.isolation } : {}),
    },
    executorId: options.executorId ?? DEFAULT_EXECUTOR_ID,
    // The server is alone on core.db: what a killed one was at goes on at once.
    reclaim: true,
    ...(options.spill ? { spill: options.spill } : {}),
  });

  const checkOpen = (): void => {
    if (closeAbort.signal.aborted) throw new Error("Core runtime is closed.");
  };

  const app: CoreRuntime = {
    ...opened,
    bytes: (runId) => ({
      open: (...what) => opened.open(runId).bytes(...what),
    }),
    state: (runId) => opened.open(runId).state(),
  };

  async function readRunState(runId: string) {
    try {
      return await app.state(runId);
    } catch (cause) {
      if (isFailed(cause, "no-such-run")) return undefined;
      throw cause;
    }
  }

  async function startProjectRun(
    projectId: string,
    runOptions: EnsureProjectRunOptions,
  ): Promise<string> {
    checkOpen();
    const run = await app.start(
      runOptions.director ?? projectDirector,
      undefined,
      {
        trigger: { type: "project.created", payload: null },
        labels: {
          ...runOptions.labels,
          tenantId: runOptions.tenantId,
          workspaceId: runOptions.workspaceId,
          projectId,
          kind: "project",
        },
        ...(runOptions.principal !== undefined
          ? { principal: runOptions.principal }
          : {}),
      },
    );
    await run.settled();
    return run.id;
  }

  async function findProjectRun(
    projectId: string,
  ): Promise<string | undefined> {
    const runs = await app.runs({ labels: { projectId, kind: "project" } });
    return runs.at(-1)?.id;
  }

  async function endRun(runId: string, reason: string): Promise<void> {
    const run = app.open(runId);
    try {
      await run.cancel(reason);
      await run.settled();
    } catch (cause) {
      if (!isFailed(cause, "no-such-run", "run-ended")) throw cause;
    }
  }

  const commitInput = async (
    runId: string,
    input: NewInput,
  ): Promise<Event> => {
    checkOpen();
    return app.open(runId).push(input);
  };

  return {
    runtime: app,
    crypto,
    coordinatorDirector,
    childDirector,
    projectDirector,
    get childDirectorCount() {
      return childDirectors.size;
    },
    findProjectRun,
    ensureProjectRun(projectId, runOptions) {
      if (closeAbort.signal.aborted)
        return Promise.reject(new Error("Core runtime is closed."));
      if (runOptions.existingRunId) {
        const requested = runOptions.existingRunId;
        return (async () =>
          (await readRunState(requested))
            ? requested
            : startProjectRun(projectId, runOptions))();
      }
      const inflight = ensuringRuns.get(projectId);
      if (inflight) return inflight;
      const promise = (async () => {
        try {
          return (
            (await findProjectRun(projectId)) ??
            (await startProjectRun(projectId, runOptions))
          );
        } finally {
          ensuringRuns.delete(projectId);
        }
      })();
      ensuringRuns.set(projectId, promise);
      return promise;
    },
    commitInput,
    async readSnapshot(runId) {
      return snapshotFromEvents(await app.open(runId).log());
    },
    async readSnapshotByProject(projectId) {
      const runId = await findProjectRun(projectId);
      if (!runId) return emptySnapshot();
      try {
        return snapshotFromEvents(await app.open(runId).log());
      } catch (cause) {
        if (isFailed(cause, "no-such-run")) return emptySnapshot();
        throw cause;
      }
    },
    async answerGate({ runId, gateId }, answer) {
      checkOpen();
      const run = app.open(runId);
      const { seq } = await run.push({
        kind: "input.answer",
        data: {
          inputId: `answer-${gateId}-${globalThis.crypto.randomUUID().slice(0, 8)}`,
          gateId,
          answer,
        },
      });
      for await (const { kind, data } of run.events({ from: seq })) {
        if (kind === "gate.cleared" && data.gateId === gateId) return;
      }
      throw new Error(`Run ${runId} ended before gate ${gateId} was cleared.`);
    },
    async pushMessage(runId, content, contextPrefix, attachments = []) {
      const committed = await commitInput(runId, {
        kind: "input.message",
        data: {
          inputId: `message-${globalThis.crypto.randomUUID()}`,
          message: {
            content,
            ...(contextPrefix !== undefined && contextPrefix !== ""
              ? { payload: { contextPrefix } }
              : {}),
            ...(attachments.length > 0
              ? { attachments: [...attachments] }
              : {}),
          },
        },
      });
      return { seq: committed.seq, at: committed.at };
    },
    async stopTurn(runId, reason = "stopped") {
      await commitInput(
        runId,
        builderModule.inputs.stopTurn(
          { reason, at: new Date().toISOString() },
          { id: `stop-turn:${globalThis.crypto.randomUUID().slice(0, 8)}` },
        ),
      );
    },
    watch(runId, afterSeq, onEvent) {
      const stopped = new AbortController();
      const { signal } = stopped;
      void (async () => {
        try {
          const run = app.open(runId);
          for await (const event of run.events({
            from: afterSeq + 1,
            signal,
          })) {
            if (signal.aborted) return;
            const classified = classifyCoreEvent(event);
            if (classified) onEvent(classified);
          }
        } catch {
          // The run was deleted.
        }
      })();
      return () => stopped.abort();
    },
    async waitIdle(runId) {
      try {
        await app.open(runId).settled();
      } catch {
        // Whoever gave the run its input hears why it could not go on.
      }
    },
    registerProject(projectId, binding) {
      projects.set(projectId, binding);
    },
    unregisterProject(projectId) {
      projects.delete(projectId);
    },
    registerChild(key, binding) {
      childDirectors.set(key, binding);
    },
    unregisterChild(key, binding) {
      if (binding !== undefined && childDirectors.get(key) !== binding) return;
      childDirectors.delete(key);
    },
    async readChildStatus(childRunId) {
      const state = await readRunState(childRunId);
      if (!state) return undefined;
      return {
        runId: childRunId,
        status: state.status.status,
        cycleTurns: state.usage.cycleTurns,
      };
    },
    cancelChild: (childRunId, reason = "stopped") => endRun(childRunId, reason),
    async listRunsByProject(projectId) {
      const runs = await app.runs({ labels: { projectId } });
      return runs.map((run) => run.id);
    },
    async readRunLogs(projectId) {
      const runs = await app.runs({ labels: { projectId } });
      return Promise.all(
        runs.map(async (run) =>
          runLog(run.id, await run.state(), await run.log()),
        ),
      );
    },
    async deleteRun(runId) {
      await endRun(runId, "project_deleted");
      try {
        await app.open(runId).delete();
      } catch (cause) {
        if (!isFailed(cause, "no-such-run")) throw cause;
      }
    },
    close() {
      if (closePromise) return closePromise;
      closeAbort.abort();
      closePromise = (async () => {
        projects.clear();
        childDirectors.clear();
        try {
          await app[Symbol.asyncDispose]();
          await Promise.allSettled(ensuringRuns.values());
        } finally {
          if (isAsyncDisposable(options.isolation)) {
            try {
              await options.isolation[Symbol.asyncDispose]();
            } catch {
              // Best-effort isolation cleanup so coreDb.close() always runs.
            }
          }
          stores[Symbol.dispose]();
          coreDb.close();
        }
      })();
      return closePromise;
    },
  };
}
