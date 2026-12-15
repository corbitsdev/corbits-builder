import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import {
  blob,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";
import { authSchema } from "./auth-schema.ts";
import { defaultDataDirectory, readEnv } from "./environment.ts";

export const docs = sqliteTable("docs", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const docVersions = sqliteTable(
  "doc_versions",
  {
    seq: integer("seq").primaryKey({ autoIncrement: true }),
    key: text("key").notNull(),
    at: integer("at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    value: text("value", { mode: "json" }).notNull(),
  },
  (t) => [index("doc_versions_key_seq_idx").on(t.key, t.seq)],
);

export const blobs = sqliteTable("blobs", {
  key: text("key").primaryKey(),
  bytes: blob("bytes", { mode: "buffer" }).notNull(),
});

export const folderVersions = sqliteTable(
  "folder_versions",
  {
    id: text("id").notNull(),
    version: integer("version").notNull(),
    projectId: text("project_id").notNull(),
    at: integer("at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    files: text("files", { mode: "json" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.id, t.version] })],
);

export const schema = {
  docs,
  docVersions,
  blobs,
  folderVersions,
  ...authSchema,
};

export function openSqliteDatabase(dbPath: string): Database {
  if (dbPath !== ":memory:") {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const sqlite = new Database(dbPath, { create: true });
  sqlite.run("PRAGMA journal_mode = WAL;");
  sqlite.run("PRAGMA busy_timeout = 5000;");
  sqlite.run("PRAGMA synchronous = NORMAL;");
  sqlite.run("PRAGMA foreign_keys = ON;");
  return sqlite;
}

const configuredDbPath =
  readEnv("BUILDER_DB_PATH") ?? join(defaultDataDirectory(), "builder.db");

// Product and authentication state in one local SQLite database.
export const db = openSqliteDatabase(configuredDbPath);
export const drizzleDb = drizzle(db, { schema });

const PRODUCT_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS docs (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER))
);
CREATE TABLE IF NOT EXISTS blobs (
  key TEXT PRIMARY KEY,
  bytes BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS doc_versions (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  value TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS doc_versions_key_seq_idx ON doc_versions (key, seq);
CREATE TABLE IF NOT EXISTS folder_versions (
  id TEXT NOT NULL,
  version INTEGER NOT NULL,
  project_id TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  files TEXT NOT NULL,
  PRIMARY KEY (id, version)
);
CREATE TABLE IF NOT EXISTS "user" (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  email_verified INTEGER NOT NULL DEFAULT 0,
  image TEXT,
  created_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  updated_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER))
);
CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  created_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  updated_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER))
);
CREATE TABLE IF NOT EXISTS account (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  access_token TEXT,
  refresh_token TEXT,
  access_token_expires_at INTEGER,
  refresh_token_expires_at INTEGER,
  scope TEXT,
  id_token TEXT,
  password TEXT,
  created_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  updated_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER))
);
CREATE TABLE IF NOT EXISTS verification (
  id TEXT PRIMARY KEY,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  updated_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER))
);
`;

export function migrateDatabase(sqlite: Database): void {
  sqlite.run(PRODUCT_SCHEMA_SQL);
}

export async function migrate(): Promise<void> {
  migrateDatabase(db);
}

export async function closeDb(): Promise<void> {
  try {
    db.run("PRAGMA wal_checkpoint(TRUNCATE);");
  } catch {
    // Best-effort WAL checkpoint before closing (e.g. :memory: or already closed).
  }
  db.close();
}

function toBuffer(bytes: Uint8Array): Buffer {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export async function readDoc<T>(key: string): Promise<T | undefined> {
  const [row] = await drizzleDb
    .select({ value: docs.value })
    .from(docs)
    .where(eq(docs.key, key));
  return row ? (row.value as T) : undefined;
}

export async function writeDoc(key: string, value: unknown) {
  const now = new Date();
  await drizzleDb
    .insert(docs)
    .values({ key, value, updatedAt: now })
    .onConflictDoUpdate({
      target: docs.key,
      set: { value, updatedAt: now },
    });
}

/** Writes a document and keeps this version of it beside the earlier ones. */
export async function keepDoc(key: string, value: unknown) {
  const now = new Date();
  drizzleDb.transaction((tx) => {
    tx.insert(docs)
      .values({ key, value, updatedAt: now })
      .onConflictDoUpdate({
        target: docs.key,
        set: { value, updatedAt: now },
      })
      .run();
    tx.insert(docVersions).values({ key, value, at: now }).run();
  });
}

export async function readBlob(
  key: string,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const [row] = await drizzleDb
    .select({ bytes: blobs.bytes })
    .from(blobs)
    .where(eq(blobs.key, key));
  return row ? new Uint8Array(row.bytes) : undefined;
}

export async function getBlobs(
  keys: readonly string[],
): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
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
  const buf = toBuffer(bytes);
  await drizzleDb
    .insert(blobs)
    .values({ key, bytes: buf })
    .onConflictDoUpdate({
      target: blobs.key,
      set: { bytes: buf },
    });
}

export async function writeBlobIfMissing(key: string, bytes: Uint8Array) {
  await drizzleDb
    .insert(blobs)
    .values({ key, bytes: toBuffer(bytes) })
    .onConflictDoNothing({ target: blobs.key });
}

function fileBlobKeysFromListing(files: unknown): string[] {
  if (typeof files !== "object" || files === null) return [];
  const keys: string[] = [];
  for (const sha of Object.values(files as Record<string, unknown>)) {
    if (typeof sha === "string" && sha !== "") keys.push(`file:${sha}`);
  }
  return keys;
}

export async function deleteProjectData(
  projectId: string,
  artifactKeys: readonly string[] = [],
): Promise<void> {
  drizzleDb.transaction((tx) => {
    const projectFolders = tx
      .select({ files: folderVersions.files })
      .from(folderVersions)
      .where(eq(folderVersions.projectId, projectId))
      .all();

    const candidateFileKeys = new Set<string>();
    for (const row of projectFolders) {
      for (const key of fileBlobKeysFromListing(row.files)) {
        candidateFileKeys.add(key);
      }
    }

    tx.delete(folderVersions)
      .where(eq(folderVersions.projectId, projectId))
      .run();

    // Preserve content-addressed file blobs still referenced by other projects.
    if (candidateFileKeys.size > 0) {
      const otherFolders = tx
        .select({ files: folderVersions.files })
        .from(folderVersions)
        .all();
      for (const row of otherFolders) {
        for (const key of fileBlobKeysFromListing(row.files)) {
          candidateFileKeys.delete(key);
        }
      }
    }

    const keysToDelete = [...new Set([...artifactKeys, ...candidateFileKeys])];
    const chunkSize = 500;
    for (let i = 0; i < keysToDelete.length; i += chunkSize) {
      tx.delete(blobs)
        .where(inArray(blobs.key, keysToDelete.slice(i, i + chunkSize)))
        .run();
    }
  });
}
