import { createHash } from "node:crypto";
import { ArtifactInputError } from "./errors.ts";

const MAX_TITLE_CHARS = 512;
// Above the upload ceiling, so a file carried as a base64 data URL still fits.
const MAX_CONTENT_BYTES = 15 * 1024 * 1024;

/** sha256 (hex) over the UTF-8 bytes of a text body. */
export function sha256Hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

export function assertTitle(title: string): void {
  if (title.length > MAX_TITLE_CHARS)
    throw new ArtifactInputError(
      `title exceeds the ${String(MAX_TITLE_CHARS)}-character limit`,
    );
}

export function assertContent(content: string): void {
  if (Buffer.byteLength(content, "utf8") > MAX_CONTENT_BYTES)
    throw new ArtifactInputError(
      `content exceeds the ${String(MAX_CONTENT_BYTES)}-byte limit`,
    );
}

// Metadata often arrives from a model's tool call as untyped JSON, so its declared type is checked
// at run time before Postgres stores whatever it is given.
export function assertMetadata(metadata: unknown): void {
  if (
    metadata !== undefined &&
    metadata !== null &&
    (typeof metadata !== "object" || Array.isArray(metadata))
  )
    throw new ArtifactInputError("metadata must be a JSON object");
}

/** The jsonb column holds only what `assertMetadata` let through. */
export function metadataOf(value: unknown): Record<string, unknown> | null {
  return (value ?? null) as Record<string, unknown> | null;
}
