import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRoutedShellTool, type Tool } from "@corbits-builder/ai";
import type { WorkOrigin } from "@corbits-builder/plugin";
import { defineDirector } from "@corbits-experimental/core";
import { createBlobsSqlite } from "@corbits-experimental/core-adapter-blobs-sqlite";
import { createCryptoWebcrypto } from "@corbits-experimental/core-adapter-crypto-webcrypto";
import { createInboxSqlite } from "@corbits-experimental/core-adapter-inbox-sqlite";
import { createLeaseSqlite } from "@corbits-experimental/core-adapter-lease-sqlite";
import { createLogStoreSqlite } from "@corbits-experimental/core-adapter-log-store-sqlite";
import {
  createLocalRuntime,
  LocalError,
  type LocalPorts,
  type LocalRuntime,
} from "@corbits-experimental/core-local";
import {
  filledLog,
  followEvents,
  moduleFold,
  TERMINAL_KINDS,
  type Access,
  type Cause,
  type Clock,
  type Command,
  type Crypto,
  type Director,
  type Event,
  type GateAnswer,
  type GateRef,
  type Inference,
  type Isolation,
  type Lease,
  type LogStore,
  type NewInput,
  type OpenGate,
  type RunStatus,
  type Secrets,
  type SpillOptions,
  type Tools,
} from "@corbits-experimental/core-protocol";
import { type } from "arktype";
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
  readonly pauseGateId?: string;
  readonly conversationLength: number;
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
  readonly clock?: Clock;
  readonly spill?: SpillOptions;
}

export interface Core {
  readonly runtime: LocalRuntime;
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
  openGates(runId: string): Promise<OpenGate[]>;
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
const InputIdData = type({ inputId: "string > 0" });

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

function failureCode(cause: unknown): string | undefined {
  return cause instanceof LocalError ? cause.failure.code : undefined;
}

function ignoreRunGone(cause: unknown): void {
  const code = failureCode(cause);
  if (code === "no-such-run" || code === "run-ended") return;
  throw cause;
}

function ignoreNoSuchRun(cause: unknown): void {
  if (failureCode(cause) === "no-such-run") return;
  throw cause;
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

function addListener<K, V>(map: Map<K, Set<V>>, key: K, fn: V): () => void {
  let set = map.get(key);
  if (!set) {
    set = new Set();
    map.set(key, set);
  }
  set.add(fn);
  return () => {
    set.delete(fn);
    if (set.size === 0) map.delete(key);
  };
}

/** Opens Core's durable SQLite runtime (`core.db`) with WAL mode and all four SQLite storage ports. */
export function openCore(options: OpenCoreOptions = {}): Core {
  const dbPath =
    options.dbPath ??
    join(options.dataDirectory ?? defaultDataDirectory(), "core.db");
  const coreDb = openSqliteDatabase(dbPath);
  const crypto = options.crypto ?? createCryptoWebcrypto();
  const clock = options.clock;
  const executorId = options.executorId ?? DEFAULT_EXECUTOR_ID;
  const projects = new Map<string, ProjectRuntimeBinding>();
  const childDirectors = new Map<string, ChildDirectorBinding>();
  const runWaiters = new Map<string, Set<() => void>>();
  const driveFailures = new Map<string, Set<(cause: unknown) => void>>();
  const activeDrives = new Map<string, Promise<void>>();
  const dirtyDrives = new Set<string>();
  const ensuringRuns = new Map<string, Promise<string>>();
  const closeAbort = new AbortController();
  let reclaimed: Promise<void> | undefined;
  let closePromise: Promise<void> | undefined;

  const wakeRun = (runId: string): void => {
    const waiters = runWaiters.get(runId);
    if (!waiters) return;
    runWaiters.delete(runId);
    for (const wake of waiters) wake();
  };

  const waitNextAppend = (
    runId: string,
    signal: AbortSignal,
  ): Promise<void> => {
    if (signal.aborted) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const done = () => {
        unsub();
        signal.removeEventListener("abort", done);
        resolve();
      };
      const unsub = addListener(runWaiters, runId, done);
      signal.addEventListener("abort", done, { once: true });
    });
  };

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

  const rawLogStore = createLogStoreSqlite({ database: coreDb });
  const logStore: LogStore = {
    ...rawLogStore,
    async append(req, signal) {
      const result = await rawLogStore.append(req, signal);
      if (result.ok) wakeRun(req.runId);
      return result;
    },
  };
  const rawLease = createLeaseSqlite({
    database: coreDb,
    ...(clock ? { clock } : {}),
  });
  const ensureReclaimed = (): Promise<void> => {
    reclaimed ??= (async () => {
      try {
        let cursor: string | undefined;
        do {
          if (closeAbort.signal.aborted) return;
          const page = await rawLogStore.listRuns({
            live: true,
            ...(cursor !== undefined ? { cursor } : {}),
          });
          for (const runId of page.runIds) {
            if (closeAbort.signal.aborted) return;
            const held = await rawLease.holder({ runId });
            if (held?.executorId === executorId) {
              await rawLease.release({ runId, lease: held.lease });
            }
          }
          cursor = page.cursor;
        } while (cursor !== undefined);
      } catch (cause) {
        reclaimed = undefined;
        throw cause;
      }
    })();
    return reclaimed;
  };
  const lease: Lease = {
    ...rawLease,
    async acquire(req, signal) {
      if (signal?.aborted) return rawLease.acquire(req, signal);
      await ensureReclaimed();
      return rawLease.acquire(req, signal);
    },
  };
  const inbox = createInboxSqlite({
    database: coreDb,
    ...(clock ? { clock } : {}),
  });
  const blobs = createBlobsSqlite({ database: coreDb });
  const hydratedLog = filledLog(rawLogStore, blobs);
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

  const ports: Partial<LocalPorts> = {
    logStore,
    lease,
    inbox,
    blobs,
    inference: options.inference ?? routedInference,
    ...(secrets ? { secrets } : {}),
    ...(options.access ? { access: options.access } : {}),
    ...(options.tools ? { tools: options.tools } : {}),
    ...(options.isolation ? { isolation: options.isolation } : {}),
  };

  const customDirectors = options.directors ?? [];
  const customRefs = new Set(customDirectors.map((d) => d.ref));
  const runtime = createLocalRuntime({
    ports,
    directors: [
      ...[coordinatorDirector, childDirector, projectDirector].filter(
        (d) => !customRefs.has(d.ref),
      ),
      ...customDirectors,
    ],
    executorId,
    ...(clock ? { clock } : {}),
    ...(options.spill ? { spill: options.spill } : {}),
  });

  const ensureDrive = (runId: string): void => {
    if (closeAbort.signal.aborted) return;
    if (activeDrives.has(runId)) {
      dirtyDrives.add(runId);
      return;
    }
    const drive = (async () => {
      let failed = false;
      try {
        await runtime.run(runId);
      } catch (cause) {
        failed = true;
        const listeners = driveFailures.get(runId);
        if (listeners) for (const notify of listeners) notify(cause);
      } finally {
        activeDrives.delete(runId);
        wakeRun(runId);
        if (
          dirtyDrives.delete(runId) &&
          !closeAbort.signal.aborted &&
          !failed
        ) {
          ensureDrive(runId);
        }
      }
    })();
    activeDrives.set(runId, drive);
  };

  async function waitForMatch<T>(
    runId: string,
    start: () => Promise<void>,
    match: (event: Event) => { done: true; value: T } | { done: false },
    endedMessage: string,
  ): Promise<T> {
    if (closeAbort.signal.aborted) throw new Error("Core runtime is closed.");
    const abort = new AbortController();
    const onClose = () => abort.abort(new Error(endedMessage));
    closeAbort.signal.addEventListener("abort", onClose, { once: true });
    let driveError: unknown;
    let hasDriveError = false;
    const unsubFailure = addListener(driveFailures, runId, (cause) => {
      driveError = cause;
      hasDriveError = true;
      abort.abort(cause);
    });
    try {
      const fromSeq = (await rawLogStore.head({ runId })) + 1;
      await start();
      ensureDrive(runId);
      const stream = followEvents(
        hydratedLog,
        { runId, fromSeq },
        () => waitNextAppend(runId, abort.signal),
        abort.signal,
      );
      for await (const event of stream) {
        const result = match(event);
        if (result.done) return result.value;
        if (TERMINAL_KINDS.has(event.kind)) throw new Error(endedMessage);
      }
      if (hasDriveError) throw driveError;
      throw new Error(endedMessage);
    } finally {
      abort.abort();
      closeAbort.signal.removeEventListener("abort", onClose);
      unsubFailure();
    }
  }

  async function readRunState(runId: string) {
    try {
      return await runtime.state(runId);
    } catch (cause) {
      if (failureCode(cause) === "no-such-run") return undefined;
      throw cause;
    }
  }

  async function startProjectRun(
    projectId: string,
    runOptions: EnsureProjectRunOptions,
  ): Promise<string> {
    if (closeAbort.signal.aborted) throw new Error("Core runtime is closed.");
    const runId = await runtime.start(runOptions.director ?? projectDirector, {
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
    });
    await runtime.run(runId);
    return runId;
  }

  async function findProjectRun(
    projectId: string,
  ): Promise<string | undefined> {
    const { runIds } = await rawLogStore.listRuns({
      labels: { projectId, kind: "project" },
    });
    return runIds.at(-1);
  }

  async function commitInput(runId: string, input: NewInput): Promise<Event> {
    const parsed = InputIdData(input.data);
    if (parsed instanceof type.errors) {
      throw new Error("commitInput requires an input with inputId.");
    }
    const { inputId } = parsed;
    return waitForMatch<Event>(
      runId,
      () => runtime.push(runId, input),
      (event) => {
        if (event.kind === "input.refused") {
          if (event.data.inputId !== inputId) return { done: false };
          throw new Error(
            event.data.message ?? `Input ${inputId} was refused.`,
          );
        }
        const data = InputIdData(event.data);
        return !(data instanceof type.errors) && data.inputId === inputId
          ? { done: true, value: event }
          : { done: false };
      },
      `Run ${runId} ended before input ${inputId} committed.`,
    );
  }

  return {
    runtime,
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
      return snapshotFromEvents(await runtime.events(runId));
    },
    async readSnapshotByProject(projectId) {
      const runId = await findProjectRun(projectId);
      if (!runId) return emptySnapshot();
      try {
        return snapshotFromEvents(await runtime.events(runId));
      } catch (cause) {
        if (failureCode(cause) === "no-such-run") return emptySnapshot();
        throw cause;
      }
    },
    openGates(runId) {
      return runtime.gates({ runId });
    },
    async answerGate(gate, answer) {
      const inputId = `answer-${gate.gateId}-${globalThis.crypto.randomUUID().slice(0, 8)}`;
      let answered = false;
      await waitForMatch<void>(
        gate.runId,
        () =>
          runtime.push(gate.runId, {
            kind: "input.answer",
            data: { inputId, gateId: gate.gateId, answer },
          }),
        (event) => {
          if (!answered) {
            if (event.kind === "input.refused") {
              if (event.data.inputId !== inputId) return { done: false };
              throw new Error(
                event.data.message ?? `Answer ${inputId} was refused.`,
              );
            }
            if (event.kind === "input.answer" && event.data.inputId === inputId)
              answered = true;
            return { done: false };
          }
          return event.kind === "gate.cleared" &&
            event.data.gateId === gate.gateId
            ? { done: true, value: undefined }
            : { done: false };
        },
        `Run ${gate.runId} ended before answer ${inputId} cleared gate ${gate.gateId}.`,
      );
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
      const abort = new AbortController();
      const onClose = () => abort.abort();
      if (closeAbort.signal.aborted) abort.abort();
      else closeAbort.signal.addEventListener("abort", onClose, { once: true });
      const stream = followEvents(
        hydratedLog,
        { runId, fromSeq: afterSeq + 1 },
        () => waitNextAppend(runId, abort.signal),
        abort.signal,
      );
      void (async () => {
        try {
          for await (const event of stream) {
            if (abort.signal.aborted) break;
            const classified = classifyCoreEvent(event);
            if (classified) onEvent(classified);
          }
        } catch {
          // Stream ends cleanly on runtime close or run deletion.
        } finally {
          closeAbort.signal.removeEventListener("abort", onClose);
        }
      })();
      return () => {
        abort.abort();
        closeAbort.signal.removeEventListener("abort", onClose);
      };
    },
    async waitIdle(runId) {
      while (true) {
        const active = activeDrives.get(runId);
        if (!active) return;
        await active.catch(() => {});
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
      const pauseGate = state.gates.find(
        (g) => g.type === "answer" && g.gateId.startsWith("before-"),
      );
      return {
        runId: childRunId,
        status: state.status.status,
        ...(pauseGate ? { pauseGateId: pauseGate.gateId } : {}),
        conversationLength: state.conversation.length,
        cycleTurns: state.usage.cycleTurns,
      };
    },
    async cancelChild(childRunId, reason = "stopped") {
      const state = await readRunState(childRunId);
      if (!state || state.status.status !== "running") return;
      await runtime.cancel(childRunId, { reason }).catch(ignoreRunGone);
      await runtime.run(childRunId).catch(ignoreRunGone);
    },
    async listRunsByProject(projectId) {
      const { runIds } = await rawLogStore.listRuns({ labels: { projectId } });
      return runIds;
    },
    async readRunLogs(projectId) {
      const { runIds } = await rawLogStore.listRuns({ labels: { projectId } });
      return Promise.all(
        runIds.map(async (runId) =>
          runLog(
            runId,
            await runtime.state(runId),
            await runtime.events(runId),
          ),
        ),
      );
    },
    async deleteRun(runId) {
      const state = await readRunState(runId);
      if (state?.status.status === "running") {
        await runtime
          .cancel(runId, { reason: "project_deleted" })
          .catch(ignoreRunGone);
        await runtime.run(runId).catch(ignoreNoSuchRun);
      }
      await runtime.delete(runId).catch(ignoreNoSuchRun);
    },
    close() {
      if (closePromise) return closePromise;
      closeAbort.abort();
      dirtyDrives.clear();
      for (const runId of Array.from(runWaiters.keys())) wakeRun(runId);
      closePromise = (async () => {
        projects.clear();
        childDirectors.clear();
        try {
          await runtime[Symbol.asyncDispose]();
          await reclaimed?.catch(() => {});
          while (activeDrives.size > 0 || ensuringRuns.size > 0) {
            await Promise.allSettled([
              ...activeDrives.values(),
              ...ensuringRuns.values(),
            ]);
          }
        } finally {
          if (isAsyncDisposable(options.isolation)) {
            try {
              await options.isolation[Symbol.asyncDispose]();
            } catch {
              // Best-effort isolation cleanup so coreDb.close() always runs.
            }
          }
          coreDb.close();
        }
      })();
      return closePromise;
    },
  };
}
