import { Database, SQLiteError } from "bun:sqlite";
import { mkdirSync, rmSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type } from "arktype";

// The data folder's owner holds an exclusive SQLite lock on server.lock for its whole life, and
// advertises where it listens in server.json. The operating system drops the lock however the owner
// exits, so a lock that cannot be taken always means a live owner.
const LOCK_FILE = "server.lock";
const RUNTIME_FILE = "server.json";
const ORIGIN_WAIT_MS = 10_000;
const ORIGIN_POLL_MS = 100;

const ServerRuntime = type("string.json.parse").to({ origin: "string.url" });

function runtimePath(dataDirectory: string): string {
  return join(dataDirectory, RUNTIME_FILE);
}

/** Takes ownership of `dataDirectory` for this process's life; false when another process owns it. */
function lockDataDirectory(dataDirectory: string): boolean {
  mkdirSync(dataDirectory, { recursive: true });
  const lock = new Database(join(dataDirectory, LOCK_FILE), { create: true });
  try {
    lock.run("BEGIN EXCLUSIVE");
  } catch (cause) {
    lock.close();
    if (cause instanceof SQLiteError && cause.code === "SQLITE_BUSY")
      return false;
    throw cause;
  }
  // Bun closes a Database the collector reclaims, which would drop the lock: the exit listener keeps
  // it reachable until the process ends.
  process.on("exit", () => {
    lock.close();
  });
  // A previous owner that was killed left its server.json naming an origin nobody serves.
  rmSync(runtimePath(dataDirectory), { force: true });
  return true;
}

export type DataDirectoryClaim =
  | { owned: true }
  | { owned: false; origin: string };

/**
 * Takes ownership of `dataDirectory`, or names the origin of the process that owns it. While the
 * owner has not advertised an origin it is either still starting or already shutting down, so this
 * keeps trying the lock too; undefined when neither settles in time.
 */
export async function claimDataDirectory(
  dataDirectory: string,
): Promise<DataDirectoryClaim | undefined> {
  const deadline = Date.now() + ORIGIN_WAIT_MS;
  while (Date.now() < deadline) {
    if (lockDataDirectory(dataDirectory)) return { owned: true };
    const text = await readFile(runtimePath(dataDirectory), "utf8").catch(
      () => undefined,
    );
    if (text !== undefined) {
      const runtime = ServerRuntime(text);
      if (!(runtime instanceof type.errors))
        return { owned: false, origin: runtime.origin };
    }
    await Bun.sleep(ORIGIN_POLL_MS);
  }
  return undefined;
}

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]", "0.0.0.0", "[::]"];

/**
 * The origin to advertise for a server listening at `bound`. Loopback and wildcard binds advertise
 * localhost: the session cookie is host-only and the interface has always been opened there, while
 * the files server's 127.0.0.1 origin stays a different site from it.
 */
export function advertisedOrigin(bound: URL): string {
  if (!LOCAL_HOSTS.includes(bound.hostname)) return bound.origin;
  const local = new URL(bound.origin);
  local.hostname = "localhost";
  return local.origin;
}

/** Advertises the owner's origin; only the lock holder writes, so a fixed temporary name is safe. */
export async function writeServerRuntime(
  dataDirectory: string,
  origin: string,
): Promise<void> {
  const temporary = join(dataDirectory, `.${RUNTIME_FILE}.tmp`);
  await writeFile(temporary, `${JSON.stringify({ origin })}\n`);
  await rename(temporary, runtimePath(dataDirectory));
}

export async function removeServerRuntime(
  dataDirectory: string,
): Promise<void> {
  await rm(runtimePath(dataDirectory), { force: true });
}
