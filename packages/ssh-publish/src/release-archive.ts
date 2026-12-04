import type { AppProduction } from "@corbits-builder/plugin";
import type { AppFiles } from "@corbits-builder/plugin/run-hub";

/** The saved app's files as a tar archive of plain files, by their paths from the app's root. */
export async function appTar(files: AppFiles["files"]) {
  return new Uint8Array(
    await new Bun.Archive(Object.fromEntries(files)).bytes(),
  );
}

/** The production settings the release script applies: how the app installs, builds and starts. */
export type Production = AppProduction;
