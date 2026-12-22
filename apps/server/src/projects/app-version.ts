import { bundleFiles, type AppFiles } from "@corbits-builder/schemas/app-files";
import { AppBundle } from "@corbits-builder/schemas/artifact";
import { type } from "arktype";
import type { BlobDescriptor } from "../core/attachment.ts";
import type { ArtifactVersion } from "./project-types.ts";

type ReadBlob = (blob: BlobDescriptor) => Promise<Uint8Array | undefined>;

const Bundle = type("string.json.parse").to(AppBundle);

/** One version's files, or undefined when their bytes are gone. */
export async function unpackApp(
  version: ArtifactVersion,
  read: ReadBlob,
): Promise<AppFiles | undefined> {
  const raw = version.blob && (await read(version.blob));
  return raw && bundleFiles(Bundle.assert(new TextDecoder().decode(raw)));
}
