// Core's four stores on a Postgres client of their own, every unqualified
// name resolved in one schema, so Core's relations never mix with Builder's
// tables in `public`.

import { createBlobsPostgres } from "@corbits-experimental/core-adapter-blobs-postgres";
import { createInboxPostgres } from "@corbits-experimental/core-adapter-inbox-postgres";
import { createLeasePostgres } from "@corbits-experimental/core-adapter-lease-postgres";
import { createLogStorePostgres } from "@corbits-experimental/core-adapter-log-store-postgres";
import type { HubPorts } from "@corbits-experimental/core-hub";
import postgres from "postgres";

/** The relations Core's postgres adapters create, all of them. */
export const CORE_RELATIONS: readonly string[] = [
  "events",
  "log_heads",
  "log_runs",
  "log_rev",
  "log_labels",
  "leases",
  "inbox",
  "inbox_closed",
  "blobs",
  "blobs_closed",
];

const SCHEMA_NAME = /^[a-z_][a-z0-9_]{0,62}$/u;

export type CoreStores = {
  readonly ports: Required<HubPorts>;
  close(): Promise<void>;
};

// The adapters create their relations on first use; touching each store
// once at boot makes a misplaced relation a boot failure rather than a
// surprise on the first run.
async function touch(ports: Required<HubPorts>): Promise<void> {
  const runId = "r-boot";
  await ports.logStore.head({ runId });
  await ports.lease.holder({ runId });
  await ports.inbox.waiting({ limit: 1 });
  await ports.blobs.stat({ runId, ids: [] });
}

async function misplaced(sql: postgres.Sql, schema: string): Promise<string[]> {
  const rows = await sql<{ schema: string; name: string }[]>`
    SELECT table_schema AS schema, table_name AS name
    FROM information_schema.tables
    WHERE table_schema IN (${schema}, 'public')
      AND table_name IN ${sql(CORE_RELATIONS)}`;
  const inSchema = new Set(
    rows.filter((row) => row.schema === schema).map((row) => row.name),
  );
  return [
    ...CORE_RELATIONS.filter((name) => !inSchema.has(name)).map(
      (name) => `${name} is missing from ${schema}`,
    ),
    ...rows
      .filter((row) => row.schema === "public")
      .map((row) => `${row.name} is in public`),
  ];
}

export async function openCoreStores(options: {
  readonly databaseUrl: string;
  readonly schema: string;
}): Promise<CoreStores> {
  const { databaseUrl, schema } = options;
  if (!SCHEMA_NAME.test(schema) || schema === "public") {
    throw new Error(
      `run-control: schema must be a lowercase identifier other than public, not ${JSON.stringify(schema)}`,
    );
  }
  const sql = postgres(databaseUrl, {
    onnotice: () => {},
    connection: { search_path: schema },
  });
  try {
    await sql.unsafe(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    const ports: Required<HubPorts> = {
      logStore: createLogStorePostgres({ sql }),
      lease: createLeasePostgres({ sql }),
      inbox: createInboxPostgres({ sql }),
      blobs: createBlobsPostgres({ sql }),
    };
    await touch(ports);
    const wrong = await misplaced(sql, schema);
    if (wrong.length > 0) {
      throw new Error(`run-control: Core's relations: ${wrong.join("; ")}`);
    }
    return { ports, close: () => sql.end() };
  } catch (error) {
    await sql.end();
    throw error;
  }
}
