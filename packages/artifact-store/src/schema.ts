import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";

// The store knows a tenant and a principal only as ids: tenancy and identity belong to the host,
// so these tables carry no foreign key into the host's tables and the library imports none of them.

// A database-generated uuid stored as text, so ids keep the host's text-id convention.
const surrogateId = () =>
  text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()::text`);

/**
 * A document: the current version's title, content, metadata and digest mirrored onto the row, so
 * a list or a detail read needs no join. `kind` is free text validated by the host, so kinds grow
 * without a migration.
 */
export const artifact = pgTable(
  "artifact",
  {
    id: surrogateId(),
    tenantId: text("tenant_id").notNull(),
    // The principal that created the document: a person's id, or the run that wrote it.
    principalId: text("principal_id"),
    // The person who owns the document; null when a run created it with no owning person.
    ownerPrincipalId: text("owner_principal_id"),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    content: text("content").notNull(),
    source: jsonb("source"),
    version: integer("version").notNull().default(1),
    metadata: jsonb("metadata"),
    // sha256 (hex) of the current version's content.
    contentSha256: text("content_sha256"),
    // Archiving hides a document from lists; it stays readable by id.
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // The id is the keyset tie-break of the list, so it is part of the index.
    index("artifact_tenant_updated_id_idx").on(t.tenantId, t.updatedAt, t.id),
    // findOrVersionArtifact looks a document up by tenant, kind and title.
    index("artifact_tenant_kind_title_idx").on(t.tenantId, t.kind, t.title),
    check("artifact_version_gte_1", sql`${t.version} >= 1`),
  ],
);

/**
 * Every version of a document, version 1 included, written with the document, so a read pinned to
 * any version resolves. The unique (artifact, version) pair makes a writer that raced past the row
 * lock fail instead of overwriting history.
 */
export const artifactVersion = pgTable(
  "artifact_version",
  {
    id: surrogateId(),
    artifactId: text("artifact_id")
      .notNull()
      .references(() => artifact.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    title: text("title").notNull(),
    content: text("content").notNull(),
    // The principal that wrote this version.
    authorId: text("author_id").notNull(),
    metadata: jsonb("metadata"),
    source: jsonb("source"),
    contentSha256: text("content_sha256"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("artifact_version_artifact_id_version").on(t.artifactId, t.version),
    check("artifact_version_version_gte_1", sql`${t.version} >= 1`),
  ],
);
