import { readFileSync } from "node:fs";
import { join } from "node:path";

export const SCRIPT_NAMES = [
  "check",
  "prepare",
  "release",
  "status",
  "unpublish",
] as const;
export type ScriptName = (typeof SCRIPT_NAMES)[number];

// Imported as a macro, so the bundled agent has each file's text inlined and reads no files.
const read = (...path: string[]) =>
  readFileSync(join(import.meta.dir, "..", ...path), "utf8");

export function serverScript(name: ScriptName): string {
  return `${read("scripts", "lib.sh")}\n${read("scripts", `${name}.sh`)}`;
}

/**
 * The files of the publish folder that are the same for every app, by their paths in it: the README,
 * the driver and, under remote/, the server scripts exactly as they are here.
 */
export function folderFiles(): Record<string, string> {
  return Object.fromEntries([
    ["README.md", read("folder", "README.md")],
    ["publish.sh", read("folder", "publish.sh")],
    ...["lib", ...SCRIPT_NAMES].map((name) => [
      `remote/${name}.sh`,
      read("scripts", `${name}.sh`),
    ]),
  ]);
}
