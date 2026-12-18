import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { connectionOptions, type DatabaseConfig } from "./index.ts";

const migrationsFolder = fileURLToPath(
  new URL("./migrations/", import.meta.url),
);

/** Applies Builder's migrations to schema `public`. Core's schema is run-control's to create. */
export async function migrateBuilderSchema(
  config: DatabaseConfig,
): Promise<void> {
  const client = postgres({
    ...connectionOptions(config),
    max: 1,
    connection: { search_path: "public" },
    onnotice: () => undefined,
  });
  try {
    await migrate(drizzle(client), {
      migrationsFolder,
      migrationsSchema: "public",
      migrationsTable: "_migrations",
    });
  } finally {
    await client.end();
  }
}
