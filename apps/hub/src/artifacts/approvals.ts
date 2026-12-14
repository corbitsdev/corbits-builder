import { and, desc, eq } from "drizzle-orm";
import {
  getArtifactVersion,
  listArtifacts,
  MAX_LIST_LIMIT,
  type ArtifactDb,
} from "@corbits-builder/artifact-store";
import { isDocumentKind } from "@corbits-builder/schemas/artifact";
import {
  declaredPackages,
  type ApprovedPackages,
} from "@corbits-builder/schemas/package-install";
import { artifactApproval } from "../db/schema.ts";

/**
 * The newest version of an artifact the person approved, while it is still stored as approved;
 * undefined when none is.
 */
export async function approvedVersion(
  db: ArtifactDb,
  tenantId: string,
  artifactId: string,
) {
  const approved = await db
    .select({
      version: artifactApproval.version,
      sha256: artifactApproval.sha256,
    })
    .from(artifactApproval)
    .where(
      and(
        eq(artifactApproval.tenantId, tenantId),
        eq(artifactApproval.artifactId, artifactId),
      ),
    )
    .orderBy(desc(artifactApproval.version));
  for (const row of approved) {
    const stored = await getArtifactVersion(db, artifactId, row.version);
    if (stored?.contentSha256 === row.sha256) return row.version;
  }
  return undefined;
}

/**
 * The packages a coder run installs without asking. With installsFreely, as its install_packages
 * grant or the project's preferences allow, it installs any registry package freely. Each document
 * also adds the packages declared in its approved version; a revision not yet approved adds
 * nothing, so a document never widens what the run may install past what the person approved.
 */
export async function approvedPackages(
  db: ArtifactDb,
  tenantId: string,
  installsFreely: boolean,
): Promise<ApprovedPackages> {
  const { rows } = await listArtifacts(db, tenantId, { limit: MAX_LIST_LIMIT });
  const documents = [];
  for (const row of rows) {
    if (!isDocumentKind(row.kind)) continue;
    const version = await approvedVersion(db, tenantId, row.id);
    if (version === undefined) continue;
    const content = (await getArtifactVersion(db, row.id, version))?.content;
    const packages = content === undefined ? [] : declaredPackages(content);
    if (packages.length) documents.push({ kind: row.kind, packages });
  }
  return { installsFreely, documents };
}
