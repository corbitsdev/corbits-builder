import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.ts";

/** Where Builder's tables are. Core's stores open their own client on schema `core`. */
export type DatabaseConfig = {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl?: boolean;
  max?: number;
  /** Pins the connection's search_path, so a test can work in a schema of its own. */
  schema?: string;
};

/** The hub's database: drizzle over Builder's schema, its transaction, and the pool's close. */
export type Database = {
  readonly db: PostgresJsDatabase<typeof schema> & { $client: postgres.Sql };
  readonly transaction: Database["db"]["transaction"];
  close(): Promise<void>;
};

/** The database or a transaction inside it, for a write that may join the caller's transaction. */
export type DatabaseExecutor =
  | Database["db"]
  | Parameters<Parameters<Database["db"]["transaction"]>[0]>[0];

const quoteIdentifier = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** How a client of Builder's database connects: the server, the account and TLS. */
export const connectionOptions = (config: DatabaseConfig) => ({
  host: config.host,
  port: config.port,
  user: config.user,
  password: config.password,
  database: config.database,
  ...(config.ssl !== undefined && { ssl: config.ssl }),
});

export function createDatabase(config: DatabaseConfig): Database {
  const client = postgres({
    ...connectionOptions(config),
    max: config.max ?? 10,
    connection: {
      // Timestamps are timestamptz; a fixed session zone keeps any text rendering of them stable.
      TimeZone: "UTC",
      // A statement still running after a minute is a stuck one; it fails instead of holding locks.
      statement_timeout: 60_000,
      ...(config.schema !== undefined && {
        search_path: quoteIdentifier(config.schema),
      }),
    },
  });
  const db = drizzle(client, { schema });
  return {
    db,
    transaction: db.transaction.bind(db),
    close: () => client.end(),
  };
}
