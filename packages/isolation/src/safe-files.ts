import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  realpath,
  rm,
  stat,
  unlink,
  type FileHandle,
} from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export const isErrnoCode = (cause: unknown, code: string) =>
  typeof cause === "object" &&
  cause !== null &&
  "code" in cause &&
  cause.code === code;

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

// macOS refuses a link anywhere on a path with O_NOFOLLOW_ANY, which Node does not name. Elsewhere
// only the last name is checked, which is enough where every folder is named by its identity.
const UNLINKED =
  process.platform === "darwin" ? 0x20000000 : constants.O_NOFOLLOW;

/** Opens `path` itself, never what a link there points at; `shown` names it in the refusal. */
async function openUnlinked(
  path: string,
  flags: number,
  shown: string,
  mode?: number,
): Promise<FileHandle> {
  try {
    return await open(path, flags, mode);
  } catch (cause) {
    if (isErrnoCode(cause, "ELOOP") || isErrnoCode(cause, "ENOTDIR"))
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
async function identityPath(folder: FileHandle): Promise<string> {
  if (process.platform === "linux") return `/proc/self/fd/${String(folder.fd)}`;
  const { dev, ino } = await folder.stat({ bigint: true });
  return `/.vol/${String(dev)}/${String(ino)}`;
}

async function isThere(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs `act` with a path to the folder at `parts` below `root`, reached without passing a link.
 *
 * macOS has no identity paths on volumes such as exFAT and network shares. There the folder keeps
 * its ordinary path. Opening a file still refuses a link anywhere on the way, but making, linking,
 * renaming or removing one can follow a folder swapped after it was checked.
 */
async function inFolder<T>(
  root: string,
  parts: readonly string[],
  make: boolean,
  act: (folder: string) => Promise<T>,
): Promise<T> {
  if (make) await mkdir(root, { recursive: true });
  const flags = constants.O_RDONLY | constants.O_DIRECTORY;
  // Links above the root are the host's own, so only the root itself is checked for one.
  let folder = await openUnlinked(root, flags | constants.O_NOFOLLOW, root);
  try {
    let path = await identityPath(folder);
    const identified = await isThere(path);
    if (!identified) path = await realpath(root);
    for (const [index, part] of parts.entries()) {
      const at = join(path, part);
      if (make)
        await mkdir(at).catch((cause: unknown) => {
          if (!isErrnoCode(cause, "EEXIST")) throw cause;
        });
      const next = await openUnlinked(
        at,
        flags | UNLINKED,
        join(root, ...parts.slice(0, index + 1)),
      );
      await folder.close();
      folder = next;
      path = identified ? await identityPath(folder) : at;
    }
    return await act(path);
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

/**
 * Runs `act` with a path to `target` below `root` that no swapped folder can redirect. `make` makes
 * the folders on the way. The last name is not checked: `act` must not follow a link there.
 */
export async function atInside<T>(
  root: string,
  target: string,
  make: boolean,
  act: (at: string) => Promise<T>,
): Promise<T> {
  const folders = partsInside(root, target);
  const name = folders.pop();
  if (name === undefined) throw new Error(`${target} is not inside ${root}`);
  return inFolder(root, folders, make, (folder) => act(join(folder, name)));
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
    return await atInside(root, target, false, async (at) => {
      const handle = await openUnlinked(
        at,
        // Without O_NONBLOCK a pipe left at this name would hold the open forever.
        constants.O_RDONLY | constants.O_NONBLOCK | UNLINKED,
        target,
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
  try {
    await atInside(root, target, false, async (at) => {
      if (options.recursive) await rm(at, { recursive: true, force: true });
      else if (!(await lstat(at)).isDirectory()) await unlink(at);
    });
  } catch (cause) {
    if (!isErrnoCode(cause, "ENOENT") && !(cause instanceof Displaced))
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
  await atInside(root, target, true, async (at) => {
    const handle = await openUnlinked(
      at,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_TRUNC |
        constants.O_NONBLOCK |
        UNLINKED,
      target,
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
