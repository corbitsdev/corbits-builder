import { SQL } from "bun";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";
import { bigserial, customType, integer, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { authSchema } from "./auth-schema.ts";
import { readEnv } from "./environment.ts";

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
});

export const docs = pgTable("docs", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const docVersions = pgTable(
  "doc_versions",
  {
    key: text("key").notNull(),
    seq: bigserial("seq", { mode: "number" }),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    value: jsonb("value").notNull(),
  },
  (t) => [primaryKey({ columns: [t.key, t.seq] })],
);

export const blobs = pgTable("blobs", {
  key: text("key").primaryKey(),
  bytes: bytea("bytes").notNull(),
});

export const records = pgTable(
  "records",
  {
    projectId: text("project_id").notNull(),
    seq: integer("seq").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    change: jsonb("change").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.seq] })],
);

export const events = pgTable(
  "events",
  {
    projectId: text("project_id").notNull(),
    seq: integer("seq").notNull(),
    event: jsonb("event").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.seq] })],
);

export const folderVersions = pgTable(
  "folder_versions",
  {
    id: text("id").notNull(),
    version: integer("version").notNull(),
    projectId: text("project_id").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    files: jsonb("files").notNull(),
  },
  (t) => [primaryKey({ columns: [t.id, t.version] })],
);

export const schema = { docs, docVersions, blobs, records, events, folderVersions, ...authSchema };

// All of the server's state, in one Postgres database. Agent workspaces are the only state on disk.
export const db = new SQL(readEnv("DATABASE_URL") ?? "postgres://builder:builder@127.0.0.1:5435/builder");
export const drizzleDb = drizzle({ client: db, schema });

export async function migrate() {
  await db`create table if not exists docs (key text primary key, value jsonb not null, updated_at timestamptz not null default now())`;
  await db`create table if not exists events (project_id text not null, seq integer not null, event jsonb not null, primary key (project_id, seq))`;
  await db`create table if not exists blobs (key text primary key, bytes bytea not null)`;
  // Every change to a project's records, in order. The records are these folded, never stored.
  await db`create table if not exists records (project_id text not null, seq integer not null, at timestamptz not null default now(), change jsonb not null, primary key (project_id, seq))`;
  // Every saved version of a kept document, so any earlier one can be read back.
  await db`create table if not exists doc_versions (key text not null, seq bigserial, at timestamptz not null default now(), value jsonb not null, primary key (key, seq))`;
  // Every filed folder version, served by the Files origin.
  await db`create table if not exists folder_versions (id text not null, version integer not null, project_id text not null, at timestamptz not null default now(), files jsonb not null, primary key (id, version))`;
  // better-auth identity, session, account, and verification tables.
  await db`create table if not exists "user" (id text primary key, name text not null, email text not null unique, email_verified boolean not null default false, image text, created_at timestamp not null default now(), updated_at timestamp not null default now())`;
  await db`create table if not exists session (id text primary key, user_id text not null references "user"(id) on delete cascade, token text not null unique, expires_at timestamp not null, ip_address text, user_agent text, created_at timestamp not null default now(), updated_at timestamp not null default now())`;
  await db`create table if not exists account (id text primary key, user_id text not null references "user"(id) on delete cascade, account_id text not null, provider_id text not null, access_token text, refresh_token text, access_token_expires_at timestamp, refresh_token_expires_at timestamp, scope text, id_token text, password text, created_at timestamp not null default now(), updated_at timestamp not null default now())`;
  await db`create table if not exists verification (id text primary key, identifier text not null, value text not null, expires_at timestamp not null, created_at timestamp not null default now(), updated_at timestamp not null default now())`;
}

export async function closeDb(): Promise<void> {
  await db.close();
}

export async function readRecords(projectId: string): Promise<{ seq: number; at: string; change: unknown }[]> {
  const rows = await drizzleDb
    .select({ seq: records.seq, at: records.at, change: records.change })
    .from(records)
    .where(eq(records.projectId, projectId))
    .orderBy(asc(records.seq));
  return rows.map((row) => ({ seq: row.seq, at: row.at.toISOString(), change: row.change }));
}

export async function appendRecord(projectId: string, seq: number, change: unknown) {
  await drizzleDb.insert(records).values({ projectId, seq, change });
}

export async function readDoc<T>(key: string): Promise<T | undefined> {
  const [row] = await drizzleDb.select({ value: docs.value }).from(docs).where(eq(docs.key, key));
  return row ? (row.value as T) : undefined;
}

export async function writeDoc(key: string, value: unknown) {
  await drizzleDb
    .insert(docs)
    .values({ key, value })
    .onConflictDoUpdate({
      target: docs.key,
      set: { value, updatedAt: sql`now()` },
    });
}

/** Writes a document and keeps this version of it beside the earlier ones. */
export async function keepDoc(key: string, value: unknown) {
  await drizzleDb.transaction(async (tx) => {
    await tx
      .insert(docs)
      .values({ key, value })
      .onConflictDoUpdate({
        target: docs.key,
        set: { value, updatedAt: sql`now()` },
      });
    await tx.insert(docVersions).values({ key, value });
  });
}

export async function readBlob(key: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const [row] = await drizzleDb.select({ bytes: blobs.bytes }).from(blobs).where(eq(blobs.key, key));
  return row ? new Uint8Array(row.bytes) : undefined;
}

export async function getBlobs(keys: readonly string[]): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
  const unique = [...new Set(keys)];
  if (unique.length === 0) return new Map();
  const rows = await drizzleDb
    .select({ key: blobs.key, bytes: blobs.bytes })
    .from(blobs)
    .where(inArray(blobs.key, unique));
  const result = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const row of rows) result.set(row.key, new Uint8Array(row.bytes));
  return result;
}

export async function writeBlob(key: string, bytes: Uint8Array) {
  await drizzleDb
    .insert(blobs)
    .values({ key, bytes })
    .onConflictDoUpdate({
      target: blobs.key,
      set: { bytes },
    });
}

export async function writeBlobIfMissing(key: string, bytes: Uint8Array) {
  await drizzleDb.insert(blobs).values({ key, bytes }).onConflictDoNothing({ target: blobs.key });
}

export async function readEvents<E>(projectId: string): Promise<E[]> {
  const rows = await drizzleDb
    .select({ event: events.event })
    .from(events)
    .where(eq(events.projectId, projectId))
    .orderBy(asc(events.seq));
  return rows.map((row) => row.event as E);
}

export async function appendEvent(projectId: string, seq: number, event: unknown) {
  await drizzleDb.insert(events).values({ projectId, seq, event });
}
