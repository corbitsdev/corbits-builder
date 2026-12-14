import {
  link,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export const MAIN = "refs/heads/main";

// A lock older than this was left by a process that died while it held it.
const STALE_LOCK_MS = 10_000;
const LOCK_RETRY_MS = 10;

const errno = (error: unknown) =>
  error instanceof Error && "code" in error ? error.code : undefined;

export async function readMain(gitdir: string): Promise<string | undefined> {
  try {
    return (await readFile(join(gitdir, MAIN), "utf8")).trim() || undefined;
  } catch (error) {
    if (errno(error) === "ENOENT") return undefined;
    throw error;
  }
}

// Takes a stale lock out of the way. Removing it by path could remove a lock another writer took
// over a moment ago, and two writers would then hold it; a rename moves exactly one file, and the
// file moved is checked to be the stale one seen, else it is put back.
async function clearStale(lock: string) {
  const seen = await stat(lock);
  if (Date.now() - seen.mtimeMs <= STALE_LOCK_MS) return;
  const moved = `${lock}.stale-${crypto.randomUUID()}`;
  await rename(lock, moved);
  const taken = await stat(moved);
  if (taken.ino !== seen.ino || taken.dev !== seen.dev)
    await link(moved, lock).catch((error: unknown) => {
      if (errno(error) !== "EEXIST") throw error;
    });
  await rm(moved, { force: true });
}

async function acquire(lock: string) {
  for (;;) {
    try {
      return await open(lock, "wx");
    } catch (error) {
      if (errno(error) !== "EEXIST") throw error;
    }
    try {
      await clearStale(lock);
    } catch (error) {
      if (errno(error) !== "ENOENT") throw error;
    }
    await sleep(LOCK_RETRY_MS);
  }
}

/**
 * Moves main from `expected` to `next` only if it still points at `expected`, under git's own
 * `<ref>.lock` convention. The hub and any external worker share the data volume, so two writers
 * can race on one repository; the loser sees `false` and builds on the winner's commit.
 */
export async function advanceMain(
  gitdir: string,
  expected: string | undefined,
  next: string,
): Promise<boolean> {
  const ref = join(gitdir, MAIN);
  const lock = `${ref}.lock`;
  await mkdir(join(gitdir, "refs", "heads"), { recursive: true });
  const handle = await acquire(lock);
  // Whether the lock file at the path is still this writer's to remove.
  let held = true;
  try {
    if ((await readMain(gitdir)) !== expected) return false;
    await handle.writeFile(`${next}\n`);
    await handle.sync();
    const own = await handle.stat();
    await handle.close();
    // A writer that lost its lock to a takeover would move the other writer's empty file onto main.
    const current = await stat(lock).catch(() => undefined);
    if (current?.ino !== own.ino || current.dev !== own.dev) {
      held = false;
      return false;
    }
    await rename(lock, ref);
    held = false;
    return true;
  } finally {
    if (held) {
      await handle.close().catch(() => undefined);
      await rm(lock, { force: true });
    }
  }
}
