// Versioned documents on Builder's own tables. The handle is any drizzle Postgres database, and
// nothing here knows about grants.
export type { ArtifactDb, ResolvedPrincipal } from "./types.ts";
export { VersionConflictError } from "./errors.ts";
export {
  getArtifact,
  getArtifactVersion,
  listArtifacts,
  listArtifactVersions,
  MAX_LIST_LIMIT,
} from "./read.ts";
export {
  createArtifact,
  findOrVersionArtifact,
  archiveArtifact,
  writeArtifactVersion,
} from "./write.ts";
