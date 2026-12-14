import { and, desc, eq, getTableColumns, isNull, lt } from "drizzle-orm";
import { metadataOf } from "./content.ts";
import { artifact, artifactVersion } from "./schema.ts";
import type {
  ArtifactDb,
  ArtifactListRow,
  ArtifactRow,
  ArtifactVersionListItem,
  ArtifactVersionRecord,
  ListArtifactsFilters,
  ListArtifactVersionsFilters,
} from "./types.ts";

export const MAX_LIST_LIMIT = 100;
const DEFAULT_LIST_LIMIT = 20;

const pageSize = (limit: number | undefined): number =>
  Math.min(
    Math.max(1, Math.floor(limit ?? DEFAULT_LIST_LIMIT)),
    MAX_LIST_LIMIT,
  );

/** By id, archived included: archiving hides, it does not revoke. */
export async function getArtifact(
  db: ArtifactDb,
  artifactId: string,
): Promise<ArtifactRow | null> {
  const [row] = await db
    .select()
    .from(artifact)
    .where(eq(artifact.id, artifactId))
    .limit(1);
  return row ?? null;
}

export async function getArtifactVersion(
  db: ArtifactDb,
  artifactId: string,
  version: number,
): Promise<ArtifactVersionRecord | null> {
  const [row] = await db
    .select({
      title: artifactVersion.title,
      content: artifactVersion.content,
      source: artifactVersion.source,
      version: artifactVersion.version,
      metadata: artifactVersion.metadata,
      contentSha256: artifactVersion.contentSha256,
    })
    .from(artifactVersion)
    .where(
      and(
        eq(artifactVersion.artifactId, artifactId),
        eq(artifactVersion.version, version),
      ),
    )
    .limit(1);
  if (!row) return null;
  return { ...row, metadata: metadataOf(row.metadata) };
}

/** Version history, newest first, keyset-paginated by version number. Never reads a body. */
export async function listArtifactVersions(
  db: ArtifactDb,
  artifactId: string,
  filters: ListArtifactVersionsFilters = {},
): Promise<{ versions: ArtifactVersionListItem[]; nextCursor: string | null }> {
  const limit = pageSize(filters.limit);
  const fetched = await db
    .select({
      version: artifactVersion.version,
      title: artifactVersion.title,
      authorId: artifactVersion.authorId,
      createdAt: artifactVersion.createdAt,
      metadata: artifactVersion.metadata,
      contentSha256: artifactVersion.contentSha256,
    })
    .from(artifactVersion)
    .where(
      and(
        eq(artifactVersion.artifactId, artifactId),
        filters.cursor === undefined
          ? undefined
          : lt(artifactVersion.version, filters.cursor),
      ),
    )
    .orderBy(desc(artifactVersion.version))
    .limit(limit + 1);
  const versions = fetched.slice(0, limit).map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
    metadata: metadataOf(row.metadata),
  }));
  const last = versions.at(-1);
  return {
    versions,
    nextCursor: fetched.length > limit && last ? String(last.version) : null,
  };
}

/** Visible artifacts of a tenant, of one kind when given, newest change first. */
export async function listArtifacts(
  db: ArtifactDb,
  tenantId: string,
  filters: ListArtifactsFilters,
): Promise<{ rows: ArtifactListRow[] }> {
  // Bodies can be large; a list never reads one.
  const { content: _content, ...listColumns } = getTableColumns(artifact);
  const rows = await db
    .select(listColumns)
    .from(artifact)
    .where(
      and(
        eq(artifact.tenantId, tenantId),
        isNull(artifact.archivedAt),
        filters.kind === undefined
          ? undefined
          : eq(artifact.kind, filters.kind),
      ),
    )
    .orderBy(desc(artifact.updatedAt), desc(artifact.id))
    .limit(pageSize(filters.limit));
  return { rows };
}
