import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import {
  errorCode,
  resolveInside,
} from "@corbits-experimental/core-adapter-kit";

// `.git` holds objects no search should read, and `node_modules` is installed, not written: both
// would drown what the model is looking for.
const SKIPPED = new Set([".git", "node_modules"]);

export type WalkedFile = {
  readonly path: string;
  /** Relative to the working directory, `/`-separated: the path the model passes back. */
  readonly relative: string;
};

const toPosix = (path: string): string =>
  sep === "/" ? path : path.split(sep).join("/");

// A symlink is followed only when it lands on a file inside the working directory; a linked
// directory is not entered, so a link cycle cannot loop the walk.
async function linkedFile(
  realRoot: string,
  path: string,
): Promise<string | undefined> {
  try {
    const real = await resolveInside(realRoot, path);
    return (await stat(real)).isFile() ? real : undefined;
  } catch {
    return undefined;
  }
}

async function entries(directory: string, raw: string): Promise<Dirent[]> {
  try {
    return await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === "EACCES") return [];
    if (errorCode(error) === "ENOENT")
      throw new Error(`directory not found: ${raw}`);
    throw error;
  }
}

/** Every file under `base` (a real path inside `realRoot`), in a stable order. */
export async function* walkFiles(
  realRoot: string,
  base: string,
  raw: string,
  signal: AbortSignal,
): AsyncGenerator<WalkedFile> {
  const info = await stat(base).catch((error: unknown) => {
    if (errorCode(error) === "ENOENT")
      throw new Error(`path not found: ${raw}`);
    throw error;
  });
  if (info.isFile()) {
    yield { path: base, relative: toPosix(relative(realRoot, base)) };
    return;
  }
  const pending = [base];
  while (pending.length > 0) {
    signal.throwIfAborted();
    const directory = pending.shift() as string;
    const listed = (await entries(directory, raw)).toSorted((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    const children: string[] = [];
    for (const entry of listed) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED.has(entry.name)) children.push(path);
        continue;
      }
      const file = entry.isFile()
        ? path
        : entry.isSymbolicLink()
          ? await linkedFile(realRoot, path)
          : undefined;
      if (file !== undefined)
        yield { path: file, relative: toPosix(relative(realRoot, path)) };
    }
    pending.unshift(...children);
  }
}
