/**
 * Thrown when a revision's `expectedVersion` does not match the current version, observed under
 * the lock that guards the write. Nothing is written.
 */
export class VersionConflictError extends Error {
  readonly currentVersion: number;
  constructor(artifactId: string, currentVersion: number) {
    super(
      `artifact ${artifactId} is at version ${String(currentVersion)}, not the one expected`,
    );
    this.name = "VersionConflictError";
    this.currentVersion = currentVersion;
  }
}

/** The artifact is absent from the tenant, or archived: a stale id must not revise what was put away. */
export class ArtifactNotFoundError extends Error {
  constructor(artifactId: string) {
    super(`artifact ${artifactId} not found`);
    this.name = "ArtifactNotFoundError";
  }
}

/** A title, body or metadata the store refuses before it reaches the database. */
export class ArtifactInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArtifactInputError";
  }
}
