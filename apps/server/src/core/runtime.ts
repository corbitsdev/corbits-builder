import { join } from "node:path";
import { createBlobsSqlite } from "@corbits-experimental/core-adapter-blobs-sqlite";
import { createCryptoWebcrypto } from "@corbits-experimental/core-adapter-crypto-webcrypto";
import { createInboxSqlite } from "@corbits-experimental/core-adapter-inbox-sqlite";
import { createLeaseSqlite } from "@corbits-experimental/core-adapter-lease-sqlite";
import { createLogStoreSqlite } from "@corbits-experimental/core-adapter-log-store-sqlite";
import {
  createLocalRuntime,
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
  listRunsByProject(projectId: string): Promise<readonly string[]>;
  deleteRun(runId: string): Promise<void>;
  close(): Promise<void>;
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
    ...(secrets ? { secrets } : {}),
    ...(options.access ? { access: options.access } : {}),
    ...(options.inference ? { inference: options.inference } : {}),
    ...(options.tools ? { tools: options.tools } : {}),
    ...(options.isolation ? { isolation: options.isolation } : {}),
  };

  const runtime = createLocalRuntime({
    ports,
    ...(options.directors ? { directors: options.directors } : {}),
    ...(options.executorId ? { executorId: options.executorId } : {}),
    ...(clock ? { clock } : {}),
    ...(options.spill ? { spill: options.spill } : {}),
  });

  let closed = false;
  return {
    runtime,
    crypto,
    async listRunsByProject(projectId: string): Promise<readonly string[]> {
      const { runIds } = await logStore.listRuns({ labels: { projectId } });
      return runIds;
    },
    async deleteRun(runId: string): Promise<void> {
      const st = await runtime.state(runId).catch(() => undefined);
      if (st?.status.status === "running") {
        await runtime
          .cancel(runId, { reason: "project_deleted" })
          .catch(() => {});
        await runtime.run(runId).catch(() => {});
      }
      try {
        await runtime.delete(runId);
      } catch {
        const purge = coreDb.transaction((id: string) => {
          for (const table of CORE_RUN_TABLES) {
            coreDb.query(`DELETE FROM ${table} WHERE run_id = ?`).run(id);
          }
        });
        purge(runId);
      }
    },
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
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
    },
  };
}

const CORE_RUN_TABLES = [
  "events",
  "log_heads",
  "log_runs",
  "log_labels",
  "blobs",
  "blobs_closed",
  "inbox",
  "inbox_closed",
  "leases",
] as const;

/**
 * Cancels, drives to terminal if possible, and deletes a persisted Core run from `core.db`.
 * Falls back to purging the run's rows directly if its director is not registered in this runtime.
 */
export async function deleteCoreRun(
  handle: CoreRuntimeHandle,
  runId: string,
): Promise<void> {
  return handle.deleteRun(runId);
}
