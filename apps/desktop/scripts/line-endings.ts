import { readdir } from "node:fs/promises";
import { extname, join } from "node:path";

// Text the packaged app reads at run time: starter kits and skills a model gets handed, prompts,
// source, and the patches the install applies. A carriage return in any of them reaches a model as
// part of its text, and it breaks its multi-line edits and a patch's context lines.
const TEXT = new Set([
  ".md",
  ".html",
  ".css",
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".json",
  ".yml",
  ".yaml",
  ".txt",
  ".svg",
  ".sh",
  ".patch",
  ".toml",
]);

/**
 * The text files under `folders` that hold a carriage return, as paths below `root`. Installed
 * dependencies are skipped: they are not ours, and some ship with Windows line endings on purpose.
 */
export async function findCarriageReturns(
  root: string,
  folders: readonly string[],
): Promise<string[]> {
  const found: string[] = [];
  const walk = async (relative: string): Promise<void> => {
    for (const entry of await readdir(join(root, relative), {
      withFileTypes: true,
    })) {
      const path = join(relative, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") await walk(path);
      } else if (
        entry.isFile() &&
        TEXT.has(extname(entry.name).toLowerCase())
      ) {
        const bytes = await Bun.file(join(root, path)).bytes();
        if (bytes.includes(13)) found.push(path);
      }
    }
  };
  for (const folder of folders) await walk(folder);
  return found;
}
