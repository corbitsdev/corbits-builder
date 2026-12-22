import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  rm,
  unlink,
  type FileHandle,
} from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export function isErrorCode(cause: unknown, code: string): boolean {
  return (
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    cause.code === code
  );
}

export function isLexicallyInside(root: string, target: string): boolean {
  const rel = relative(resolve(root), resolve(target));
  return (
    rel !== "" &&
    rel !== ".." &&
    !rel.startsWith(`..${sep}`) &&
    !isAbsolute(rel)
  );
}

/** A link, or something of another kind, where the host expected its own file or folder. */
class Displaced extends Error {}

/** Opens `path` itself, never what a link there points at; `shown` names it in the refusal. */
async function openUnlinked(
  path: string,
  flags: number,
  shown: string,
  mode?: number,
): Promise<FileHandle> {
  try {
    return await open(path, flags | constants.O_NOFOLLOW, mode);
  } catch (cause) {
    if (isErrorCode(cause, "ELOOP") || isErrorCode(cause, "ENOTDIR"))
      throw new Displaced(
        `Refusing ${shown}: it is a symbolic link or not a folder`,
      );
    throw cause;
  }
}

/**
 * A path naming an open folder by its identity. Commands may swap any folder in a workspace for a
 * link at any moment, so a path checked now can lead elsewhere when it is used; this one cannot.
 */
async function pathOf(folder: FileHandle): Promise<string> {
  if (process.platform === "linux") return `/proc/self/fd/${String(folder.fd)}`;
  const { dev, ino } = await folder.stat({ bigint: true });
  return `/.vol/${String(dev)}/${String(ino)}`;
}

/** Runs `act` with a path to the folder at `parts` below `root`, reached without passing a link. */
async function inFolder<T>(
  root: string,
  parts: readonly string[],
  make: boolean,
  act: (folder: string) => Promise<T>,
): Promise<T> {
  if (make) await mkdir(root, { recursive: true });
  const flags = constants.O_RDONLY | constants.O_DIRECTORY;
  let folder = await openUnlinked(root, flags, root);
  try {
    for (const [index, part] of parts.entries()) {
      const at = join(await pathOf(folder), part);
      if (make)
        await mkdir(at).catch((cause: unknown) => {
          if (!isErrorCode(cause, "EEXIST")) throw cause;
        });
      const next = await openUnlinked(
        at,
        flags,
        join(root, ...parts.slice(0, index + 1)),
      );
      await folder.close();
      folder = next;
    }
    return await act(await pathOf(folder));
  } finally {
    await folder.close();
  }
}

/** The names that lead from `root` to `target`; none when they are the same folder. */
function partsInside(root: string, target: string): string[] {
  if (target.includes("\0")) throw new Error(`${target} contains a NUL byte`);
  const path = resolve(root, target);
  if (path === resolve(root)) return [];
  if (!isLexicallyInside(root, path))
    throw new Error(`${target} is outside ${root}`);
  return relative(root, path).split(sep);
}

/** The folders between `root` and the file `target`, and the file's name in the last of them. */
function placeInside(root: string, target: string) {
  const folders = partsInside(root, target);
  const name = folders.pop();
  if (name === undefined) throw new Error(`${target} is not inside ${root}`);
  return { folders, name, path: resolve(root, target) };
}

/** Makes the folder at `target` below `root`, and those above it, without passing a link. */
export async function safeMkdirInside(
  root: string,
  target: string,
): Promise<void> {
  await inFolder(root, partsInside(root, target), true, () =>
    Promise.resolve(),
  );
}

/** Reads a regular file below `root`; undefined when it is missing or reached through a link. */
export async function safeReadInside(
  root: string,
  target: string,
): Promise<Uint8Array | undefined> {
  try {
    const { folders, name, path } = placeInside(root, target);
    return await inFolder(root, folders, false, async (folder) => {
      const handle = await openUnlinked(
        join(folder, name),
        // Without O_NONBLOCK a pipe left at this name would hold the open forever.
        constants.O_RDONLY | constants.O_NONBLOCK,
        path,
      );
      try {
        if (!(await handle.stat()).isFile()) return undefined;
        return new Uint8Array(await handle.readFile());
      } finally {
        await handle.close();
      }
    });
  } catch {
    return undefined;
  }
}

/**
 * Removes a file or link below `root`, or with `recursive` a folder too. Does nothing when it is
 * missing or reached through a link.
 */
export async function safeRemoveInside(
  root: string,
  target: string,
  options: { recursive?: boolean } = {},
): Promise<void> {
  const { folders, name } = placeInside(root, target);
  try {
    await inFolder(root, folders, false, async (folder) => {
      const at = join(folder, name);
      if (options.recursive) await rm(at, { recursive: true, force: true });
      else if (!(await lstat(at)).isDirectory()) await unlink(at);
    });
  } catch (cause) {
    if (!isErrorCode(cause, "ENOENT") && !(cause instanceof Displaced))
      throw cause;
  }
}

/** Writes a regular file below `root`, making its folders; refuses a link at or on the way to it. */
export async function safeWriteInside(
  root: string,
  target: string,
  content: string | Uint8Array,
  mode = 0o644,
): Promise<void> {
  const { folders, name, path } = placeInside(root, target);
  await inFolder(root, folders, true, async (folder) => {
    const handle = await openUnlinked(
      join(folder, name),
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_TRUNC |
        constants.O_NONBLOCK,
      path,
      mode,
    );
    try {
      await handle.writeFile(content);
    } finally {
      await handle.close();
    }
  });
}

/**
 * Writes files into the folder `at` below `root`; a path that leads outside that folder is skipped.
 * `root` is a folder commands cannot swap, such as the workspace itself, so `at` is never joined to it.
 */
export async function writeBundle(
  root: string,
  files: Readonly<Record<string, string | Uint8Array>>,
  at = ".",
) {
  const folder = resolve(root, at);
  for (const [path, data] of Object.entries(files)) {
    if (
      path.includes("\0") ||
      !isLexicallyInside(folder, resolve(folder, path))
    )
      continue;
    await safeWriteInside(root, join(at, path), data);
  }
}
