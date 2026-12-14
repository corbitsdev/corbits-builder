import { and, desc, eq, isNull, sql } from "drizzle-orm";
import {
  assertContent,
  assertMetadata,
  assertTitle,
  metadataOf,
  sha256Hex,
} from "./content.ts";
import { ArtifactNotFoundError, VersionConflictError } from "./errors.ts";
import { artifact, artifactVersion } from "./schema.ts";
import type {
  ArtifactDb,
  ArtifactRow,
  ArtifactTx,
  CreateArtifactArgs,
  FindOrVersionArtifactArgs,
  FindOrVersionArtifactResult,
  WriteArtifactVersionArgs,
  WriteArtifactVersionResult,
} from "./types.ts";

/**
 * Creates an artifact and its version 1 in one transaction. Version 1 is written eagerly, so a read
 * pinned to version 1 resolves for an artifact that is never revised. It never dedupes by title;
 * `findOrVersionArtifact` is the converging write.
 */
export async function createArtifact(
  tx: ArtifactTx,
  args: CreateArtifactArgs,
): Promise<ArtifactRow> {
  assertTitle(args.title);
  assertContent(args.content);
  assertMetadata(args.metadata);
  const metadata = args.metadata ?? null;
  const contentSha256 = args.contentSha256 ?? sha256Hex(args.content);
  const now = new Date();
  const [row] = await tx
    .insert(artifact)
    .values({
      tenantId: args.scope.tenantId,
      principalId: args.scope.principalId,
      ownerPrincipalId: args.ownerPrincipalId,
      kind: args.kind,
      title: args.title,
      content: args.content,
      source: args.source,
      version: 1,
      metadata,
      contentSha256,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  if (!row) throw new Error("insert into artifact returned no row");
  await tx.insert(artifactVersion).values({
    artifactId: row.id,
    version: 1,
    title: args.title,
    content: args.content,
    source: args.source,
    authorId: args.scope.principalId,
    metadata,
    contentSha256,
    createdAt: now,
  });
  return row;
}

/**
 * The lock-and-write core of a revision, on the caller's transaction so it composes with a lock the
 * caller already holds. `FOR UPDATE` serializes writers on one id; the unique (artifact, version)
 * pair is the second half of that guard.
 */
async function reviseArtifact(
  tx: ArtifactTx,
  args: WriteArtifactVersionArgs,
): Promise<ArtifactRow> {
  assertMetadata(args.metadata);
  const [existing] = await tx
    .select()
    .from(artifact)
    .where(
      and(
        eq(artifact.id, args.artifactId),
        eq(artifact.tenantId, args.scope.tenantId),
      ),
    )
    .for("update")
    .limit(1);
  if (!existing || existing.archivedAt !== null)
    throw new ArtifactNotFoundError(args.artifactId);
  if (
    args.expectedVersion !== undefined &&
    args.expectedVersion !== existing.version
  )
    throw new VersionConflictError(args.artifactId, existing.version);

  const changed = args.content;
  if (changed !== undefined) assertContent(changed);
  const content = changed ?? existing.content;
  const version = existing.version + 1;
  const title = args.title ?? existing.title;
  const metadata =
    args.metadata === undefined ? existing.metadata : args.metadata;
  // An unchanged body keeps its digest: a blob-backed file's digest is of its bytes, not of the
  // pointer in `content`, so it cannot be recomputed here.
  const contentSha256 =
    changed === undefined ? existing.contentSha256 : sha256Hex(content);
  const now = new Date();

  const [updated] = await tx
    .update(artifact)
    .set({ title, content, version, metadata, contentSha256, updatedAt: now })
    .where(eq(artifact.id, args.artifactId))
    .returning();
  if (!updated) throw new ArtifactNotFoundError(args.artifactId);
  await tx.insert(artifactVersion).values({
    artifactId: args.artifactId,
    version,
    title,
    content,
    source: existing.source,
    authorId: args.scope.principalId,
    metadata,
    contentSha256,
    createdAt: now,
  });
  return updated;
}

/** Revises an artifact: bumps `version` and appends a history row, under a row lock. */
export async function writeArtifactVersion(
  db: ArtifactDb,
  args: WriteArtifactVersionArgs,
): Promise<WriteArtifactVersionResult> {
  if (
    args.title === undefined &&
    args.content === undefined &&
    args.metadata === undefined
  )
    throw new Error(
      "provide content, title or metadata to revise the artifact",
    );
  if (args.title !== undefined) assertTitle(args.title);
  const row = await db.transaction((tx) => reviseArtifact(tx, args));
  return {
    artifactId: row.id,
    version: row.version,
    title: row.title,
    metadata: metadataOf(row.metadata),
    contentSha256: row.contentSha256,
  };
}

// The two-int4 advisory lock space is disjoint from the one-bigint space, so this namespace is the
// find-or-version lock's alone. Changing it would let a deployed writer stop serializing against
// one already in flight.
const FIND_OR_VERSION_LOCK_NAMESPACE = 0x0a27_1f05;

/**
 * Finds a visible artifact by tenant, kind and title and versions it, or creates it. Nothing in the
 * schema makes that triple unique, so the lookup and the write run under a transaction-scoped
 * advisory lock on the triple: concurrent callers converge on one artifact, the first creating
 * version 1 and each later one adding a version. An archived match is not revived; a fresh artifact
 * is created instead.
 */
export async function findOrVersionArtifact(
  db: ArtifactDb,
  args: FindOrVersionArtifactArgs,
): Promise<FindOrVersionArtifactResult> {
  return await db.transaction(async (tx) => {
    // Joined with the unit separator so ("ab", "c") and ("a", "bc") take different keys.
    const lockKey = [args.scope.tenantId, args.kind, args.title].join("\u001f");
    await tx.execute(
      sql`select pg_advisory_xact_lock(${FIND_OR_VERSION_LOCK_NAMESPACE}, hashtext(${lockKey}))`,
    );
    const [existing] = await tx
      .select({ id: artifact.id })
      .from(artifact)
      .where(
        and(
          eq(artifact.tenantId, args.scope.tenantId),
          eq(artifact.kind, args.kind),
          eq(artifact.title, args.title),
          isNull(artifact.archivedAt),
        ),
      )
      .orderBy(desc(artifact.updatedAt))
      .limit(1);
    const metadata =
      args.metadata === undefined ? {} : { metadata: args.metadata };
    if (existing) {
      const row = await reviseArtifact(tx, {
        scope: args.scope,
        artifactId: existing.id,
        content: args.content,
        ...metadata,
      });
      return { artifact: row, outcome: "revised" as const };
    }
    const row = await createArtifact(tx, {
      scope: args.scope,
      ownerPrincipalId: args.ownerPrincipalId,
      kind: args.kind,
      title: args.title,
      content: args.content,
      source: args.source,
      ...metadata,
    });
    return { artifact: row, outcome: "created" as const };
  });
}

/** Idempotent: re-archiving keeps the first timestamp. Returns the row as the database holds it. */
export async function archiveArtifact(
  db: ArtifactDb,
  row: ArtifactRow,
): Promise<ArtifactRow> {
  if (row.archivedAt !== null) return row;
  const [updated] = await db
    .update(artifact)
    .set({ archivedAt: new Date() })
    .where(and(eq(artifact.id, row.id), isNull(artifact.archivedAt)))
    .returning();
  if (updated) return updated;
  // No row matched: a concurrent archive won. Answer with what the database now holds.
  const [current] = await db
    .select()
    .from(artifact)
    .where(eq(artifact.id, row.id))
    .limit(1);
  if (!current) throw new ArtifactNotFoundError(row.id);
  return current;
}
