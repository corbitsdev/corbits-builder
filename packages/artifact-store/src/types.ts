import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { artifact } from "./schema.ts";

/**
 * Any drizzle Postgres handle. Every query names its table, so the hub passes the database it
 * already has, whatever schema it was built with.
 */
export type ArtifactDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;
/** The handle inside a transaction. Every write path takes one of these. */
export type ArtifactTx = Parameters<
  Parameters<ArtifactDb["transaction"]>[0]
>[0];

export type ArtifactRow = typeof artifact.$inferSelect;
/** Row shape returned by `listArtifacts`: no `content`. */
export type ArtifactListRow = Omit<ArtifactRow, "content">;

/** Who an operation runs as: the tenant it writes in and the id of the person or run acting. */
export type ResolvedPrincipal = { tenantId: string; principalId: string };

export type CreateArtifactArgs = {
  scope: ResolvedPrincipal;
  /** The person who owns this artifact; null for an agent with no owning member. */
  ownerPrincipalId: string | null;
  kind: string;
  title: string;
  content: string;
  source: Record<string, unknown>;
  /** Opaque to the package; stored and returned as-is on every version read. */
  metadata?: Record<string, unknown> | null;
  /** The digest of a blob-backed file's bytes, whose `content` is a pointer rather than the bytes. */
  contentSha256?: string;
};

export type WriteArtifactVersionArgs = {
  scope: ResolvedPrincipal;
  artifactId: string;
  title?: string;
  content?: string;
  metadata?: Record<string, unknown> | null;
  expectedVersion?: number;
};

export type WriteArtifactVersionResult = {
  artifactId: string;
  version: number;
  title: string;
  metadata: Record<string, unknown> | null;
  contentSha256: string | null;
};

export type ArtifactVersionRecord = {
  title: string;
  content: string;
  version: number;
  metadata: Record<string, unknown> | null;
  contentSha256: string | null;
  source: unknown;
};

export type ArtifactVersionListItem = {
  version: number;
  title: string;
  authorId: string;
  createdAt: string;
  metadata: Record<string, unknown> | null;
  contentSha256: string | null;
};
export type ListArtifactVersionsFilters = { cursor?: number; limit?: number };

export type ListArtifactsFilters = { kind?: string; limit?: number };

export type FindOrVersionArtifactArgs = {
  scope: ResolvedPrincipal;
  /** Owner of a newly created artifact; ignored when an existing one is revised. */
  ownerPrincipalId: string | null;
  kind: string;
  title: string;
  content: string;
  /** Provenance of a fresh artifact only. */
  source: Record<string, unknown>;
  /** Opaque; omitted on revise carries the prior version's metadata forward. */
  metadata?: Record<string, unknown> | null;
};
export type FindOrVersionArtifactResult = {
  artifact: ArtifactRow;
  outcome: "created" | "revised";
};
