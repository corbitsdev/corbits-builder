// A database of its own for one test file, with the vault's tables, dropped afterwards.
import { randomBytes } from "node:crypto";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { VaultDb } from "./types.ts";
import * as schema from "./schema.ts";

export type TestDatabase = {
  readonly db: VaultDb;
  readonly sql: postgres.Sql;
  close(): Promise<void>;
};

export async function openTestDatabase(
  url: string,
  label: string,
): Promise<TestDatabase> {
  const name = `builder_core_test_vault_${label}_${randomBytes(4).toString("hex")}`;
  const admin = postgres(url, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database "${name}"`);
  const own = new URL(url);
  own.pathname = `/${name}`;
  const client = postgres(own.toString(), {
    max: 8,
    onnotice: () => {},
    connection: { TimeZone: "UTC" },
  });
  const statements = await generateMigration(
    generateDrizzleJson({}),
    generateDrizzleJson({ ...schema }),
  );
  for (const statement of statements) await client.unsafe(statement);
  return {
    db: drizzle(client),
    sql: client,
    async close() {
      await client.end();
      await admin.unsafe(`drop database if exists "${name}" with (force)`);
      await admin.end();
    },
  };
}
