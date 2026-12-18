import { join } from "node:path";
import { createRoutedShellTool, type Tool } from "@corbits-builder/ai";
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
import type {
  Access,
  Clock,
  Crypto,
  Director,
  Inference,
  Isolation,
  Secrets,
  SpillOptions,
  Tools,
} from "@corbits-experimental/core-protocol";
import type { Vault } from "../credentials/vault.ts";
import { openSqliteDatabase } from "../db/db.ts";
import { defaultDataDirectory } from "../db/environment.ts";
import { createVaultSecrets } from "./secrets.ts";

export { totalUsage } from "@corbits-experimental/core-protocol";
export type { Access } from "@corbits-experimental/core-protocol";

export interface ProjectRuntimeBinding {
  readonly coordinatorDirector: Director;
  readonly shellTool: Tool;
  readonly inference: Inference;
}

export interface SpecialistRuntimeBinding {
  readonly director: Director;
  readonly shellTool: Tool;
}

export interface OpenCoreRuntimeOptions {
  /** Override the SQLite path (defaults to `<dataDirectory>/core.db`). Supports `:memory:`. */
  readonly dbPath?: string;
  /** Data directory holding `core.db` when `dbPath` is omitted. */
  readonly dataDirectory?: string;
  /** Builder Vault used to construct the default Secrets port when `secrets` is omitted. */
  readonly vault?: Vault;
  /** Default tenant id for the Vault Secrets port when a run context omits `labels.tenantId`. */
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

export interface CoreRuntimeHandle {
  readonly runtime: LocalRuntime;
  readonly crypto: Crypto;
  readonly coordinatorDirector: Director;
  readonly specialistDirector: Director;
  readonly specialistCount: number;
  registerProject(projectId: string, binding: ProjectRuntimeBinding): void;
  unregisterProject(projectId: string): void;
  registerSpecialist(key: string, binding: SpecialistRuntimeBinding): void;
  unregisterSpecialist(key: string): void;
  listRunsByProject(projectId: string): Promise<readonly string[]>;
  deleteRun(runId: string): Promise<void>;
  close(): Promise<void>;
}

function failureCode(cause: unknown): string | undefined {
  return cause instanceof LocalError ? cause.failure.code : undefined;
}

/**
 * Opens Core's durable SQLite runtime (`core.db`) with WAL mode and all four SQLite storage ports
 * (`logStore`, `lease`, `inbox`, `blobs`) wired onto one shared connection.
 */
export function openCoreRuntime(
  options: OpenCoreRuntimeOptions = {},
): CoreRuntimeHandle {
  const dbPath =
    options.dbPath ??
    join(options.dataDirectory ?? defaultDataDirectory(), "core.db");
  const coreDb = openSqliteDatabase(dbPath);
  const crypto = options.crypto ?? createCryptoWebcrypto();
  const clock = options.clock;
  const projects = new Map<string, ProjectRuntimeBinding>();
  const specialists = new Map<string, SpecialistRuntimeBinding>();

  const coordinatorDirector = defineDirector({
    id: "coordinator",
    tools: [
      createRoutedShellTool((context) => {
        const projectId = context.labels?.projectId;
        return projectId ? projects.get(projectId)?.shellTool : undefined;
      }),
    ],
    decide(state, cause) {
      const projectId = state.status.labels?.projectId;
      const binding = projectId ? projects.get(projectId) : undefined;
      if (binding) return binding.coordinatorDirector.decide(state, cause);
      if (cause.type === "input" && cause.event.kind === "input.cancel") {
        return [];
      }
      return [
        {
          type: "fail",
          error: {
            code: "session-closed",
            message: "Project session is closed.",
            retryable: false,
          },
        },
      ];
    },
  });

  const specialistDirector = defineDirector({
    id: "specialist",
    tools: [
      createRoutedShellTool((context) => {
        const specialistKey = context.labels?.specialistKey;
        return specialistKey
          ? specialists.get(specialistKey)?.shellTool
          : undefined;
      }),
    ],
    decide(state, cause) {
      const specialistKey = state.status.labels?.specialistKey;
      const binding = specialistKey
        ? specialists.get(specialistKey)
        : undefined;
      if (binding) return binding.director.decide(state, cause);
      if (cause.type === "input" && cause.event.kind === "input.cancel") {
        return [];
      }
      return [
        {
          type: "fail",
          error: {
            code: "specialist-closed",
            message: "Specialist run is closed.",
            retryable: false,
          },
        },
      ];
    },
  });

  const routedInference: Inference = {
    complete(input, context, signal) {
      const projectId = context.labels?.projectId;
      const binding = projectId ? projects.get(projectId) : undefined;
      if (!binding) {
        return Promise.resolve({
          ok: false,
          error: {
            code: "aborted",
            message: "Project session is closed.",
            retryable: false,
          },
        });
      }
      return binding.inference.complete(input, context, signal);
    },
  };

  const logStore = createLogStoreSqlite({ database: coreDb });
  const lease = createLeaseSqlite({
    database: coreDb,
    ...(clock ? { clock } : {}),
  });
  const inbox = createInboxSqlite({
    database: coreDb,
    ...(clock ? { clock } : {}),
  });
  const blobs = createBlobsSqlite({ database: coreDb });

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
  const customRefs = new Set(customDirectors.map((director) => director.ref));
  const defaultDirectors: Director[] = [];
  if (!customRefs.has(coordinatorDirector.ref))
    defaultDirectors.push(coordinatorDirector);
  if (!customRefs.has(specialistDirector.ref))
    defaultDirectors.push(specialistDirector);
  const directors = [...defaultDirectors, ...customDirectors];

  const runtime = createLocalRuntime({
    ports,
    directors,
    ...(options.executorId ? { executorId: options.executorId } : {}),
    ...(clock ? { clock } : {}),
    ...(options.spill ? { spill: options.spill } : {}),
  });

  let closePromise: Promise<void> | undefined;
  return {
    runtime,
    crypto,
    coordinatorDirector,
    specialistDirector,
    get specialistCount() {
      return specialists.size;
    },
    registerProject(projectId: string, binding: ProjectRuntimeBinding): void {
      projects.set(projectId, binding);
    },
    unregisterProject(projectId: string): void {
      projects.delete(projectId);
    },
    registerSpecialist(key: string, binding: SpecialistRuntimeBinding): void {
      specialists.set(key, binding);
    },
    unregisterSpecialist(key: string): void {
      specialists.delete(key);
    },
    async listRunsByProject(projectId: string): Promise<readonly string[]> {
      const { runIds } = await logStore.listRuns({ labels: { projectId } });
      return runIds;
    },
    async deleteRun(runId: string): Promise<void> {
      const st = await runtime.state(runId).catch((cause: unknown) => {
        if (failureCode(cause) === "no-such-run") return undefined;
        throw cause;
      });
      if (st?.status.status === "running") {
        await runtime
          .cancel(runId, { reason: "project_deleted" })
          .catch((cause: unknown) => {
            const code = failureCode(cause);
            if (code === "no-such-run" || code === "run-ended") return;
            throw cause;
          });
        await runtime.run(runId).catch((cause: unknown) => {
          if (failureCode(cause) === "no-such-run") return;
          throw cause;
        });
      }
      try {
        await runtime.delete(runId);
      } catch (cause) {
        if (failureCode(cause) === "no-such-run") return;
        throw cause;
      }
    },
    close(): Promise<void> {
      if (closePromise) return closePromise;
      closePromise = (async () => {
        projects.clear();
        specialists.clear();
        try {
          await runtime[Symbol.asyncDispose]();
        } finally {
          if (options.isolation && Symbol.asyncDispose in options.isolation) {
            try {
              await (options.isolation as unknown as AsyncDisposable)[
                Symbol.asyncDispose
              ]();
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

/** Cancels, drives to terminal if running, and deletes a persisted Core run from `core.db`. */
export async function deleteCoreRun(
  handle: CoreRuntimeHandle,
  runId: string,
): Promise<void> {
  return handle.deleteRun(runId);
}
