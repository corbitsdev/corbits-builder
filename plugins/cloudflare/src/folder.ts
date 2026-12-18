import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The files of the publish folder that are the same for every app, by their paths in it. Imported
 * as a macro, so the bundled agent has their text inlined and reads no files.
 */
export function folderFiles(): Record<string, string> {
  const read = (name: string) =>
    readFileSync(join(import.meta.dir, "..", "assets", "folder", name), "utf8");
  return { "README.md": read("README.md"), "publish.sh": read("publish.sh") };
}
