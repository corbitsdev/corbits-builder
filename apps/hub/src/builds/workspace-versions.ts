import { constants, type Stats } from "node:fs";
import { lstat, open, readdir, readFile, realpath } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, relative } from "node:path";
import ignore, { type Ignore } from "ignore";
import { getLogger } from "@corbits-builder/log";
import { EXCLUDED, type AppRepository } from "@corbits-builder/app-repository";
import { requestErrorMetadata } from "../request-error.ts";
import { linkOrGone } from "./app-workspace.ts";

// The label of a version requested after check-app passed, and the one it falls back to when the
// files changed since the check.
const CHECK_PASSED = "Check passed";
export const EDIT = "Edit";
export const START = "Start";
const VERSION_MS = 120_000;
const LISTED_PATHS = 10;
// Failures that no change to the workspace can clear.
const PERMANENT = /^app_path_conflict:/;
const log = getLogger(["corbits-builder", "hub", "app-repository"]);

type FileMeta = {
  ino: number;
  size: number;
  mode: number;
  mtimeMs: number;
  ctimeMs: number;
};
type Cached = FileMeta & { bytes: Uint8Array; digest: string; at: number };

// Re-read files whose mtime/ctime sit within Git's 1s racy-clean window of when they were cached,
// so same-tick same-size rewrites (even on coarse-tick FS) never commit stale bytes.
const RACY_METADATA_WINDOW_MS = 1_000;

const sameStatFields = (cached: FileMeta, stats: Stats) =>
  cached.mtimeMs === stats.mtimeMs &&
  cached.size === stats.size &&
  cached.ino === stats.ino &&
  cached.mode === stats.mode &&
  cached.ctimeMs === stats.ctimeMs;

const sameMetadata = (cached: Cached, stats: Stats) =>
  sameStatFields(cached, stats) &&
  Math.max(stats.mtimeMs, stats.ctimeMs) < cached.at - RACY_METADATA_WINDOW_MS;

const fingerprintLine = (filepath: string, meta: FileMeta) =>
  `${filepath}\0${meta.ino}\0${meta.size}\0${meta.mode}\0${meta.mtimeMs}\0${meta.ctimeMs}\n`;

const digestOf = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

const oneLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error))
    .replace(/\s+/g, " ")
    .trim();

// isomorphic-git takes no signal, so the caller stops waiting instead.
const abortable = <T>(work: Promise<T>, signal: AbortSignal) =>
  new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    work
      // oxlint-disable-next-line promise/prefer-await-to-then
      .then(resolve, reject)
      // oxlint-disable-next-line promise/prefer-await-to-then
      .finally(() => signal.removeEventListener("abort", abort));
  });

/** The summary line and body of a version, from the files it changed. */
function summary(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
) {
  const added = [...after.keys()].filter((path) => !before.has(path));
  const changed = [...after].filter(
    ([path, digest]) => before.has(path) && before.get(path) !== digest,
  );
  const removed = [...before.keys()].filter((path) => !after.has(path));
  const count = added.length + changed.length + removed.length;
  const named = [
    ...added.map((path) => `added ${path}`),
    ...changed.map(([path]) => `changed ${path}`),
    ...removed.map((path) => `removed ${path}`),
  ];
  const listed = named.slice(0, LISTED_PATHS).join(", ");
  const more =
    named.length > LISTED_PATHS
      ? ` and ${named.length - LISTED_PATHS} more`
      : "";
  return {
    title: `${count} file${count === 1 ? "" : "s"} changed`,
    body: listed + more,
  };
}

/**
 * The workspace's own files: what its .gitignore files leave in and the repository does not
 * exclude. A symlink is never followed or stored, and a directory is entered only while its real
 * location is still the one the walk reached it by, since the sandbox writes the workspace.
 */
async function walk(
  workspace: string,
  root: string,
  directory: string,
  ignores: readonly { base: string; rules: Ignore }[],
  signal: AbortSignal,
  visit: (path: string, filepath: string, stats: Stats) => Promise<void>,
) {
  signal.throwIfAborted();
  let entries;
  try {
    if (!(await lstat(directory)).isDirectory()) return;
    if (
      (await realpath(directory)) !== join(root, relative(workspace, directory))
    )
      return;
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (linkOrGone(error)) return;
    throw error;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  let scoped = ignores;
  if (entries.some((entry) => entry.isFile() && entry.name === ".gitignore")) {
    try {
      const rules = await readFile(join(directory, ".gitignore"), "utf8");
      scoped = [...ignores, { base: directory, rules: ignore().add(rules) }];
    } catch (error) {
      if (!linkOrGone(error)) throw error;
    }
  }
  const ignored = (path: string, isDirectory: boolean) =>
    scoped.some(({ base, rules }) =>
      rules.ignores(relative(base, path) + (isDirectory ? "/" : "")),
    );
  for (const entry of entries) {
    signal.throwIfAborted();
    if (!entry.isDirectory() && !entry.isFile()) continue;
    const path = join(directory, entry.name);
    const filepath = relative(workspace, path);
    if (EXCLUDED(filepath) || ignored(path, entry.isDirectory())) continue;
    if (entry.isDirectory()) {
      await walk(workspace, root, path, scoped, signal, visit);
      continue;
    }
    let stats: Stats;
    try {
      stats = await lstat(path);
    } catch (error) {
      if (linkOrGone(error)) continue;
      throw error;
    }
    if (stats.isFile()) await visit(path, filepath, stats);
  }
}

// A regular file's bytes, opened without following a symlink; undefined when it was swapped for
// something else or removed since it was listed.
async function readRegular(
  path: string,
): Promise<{ bytes: Uint8Array; stats: Stats } | undefined> {
  let file;
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (linkOrGone(error)) return undefined;
    throw error;
  }
  try {
    const stats = await file.stat();
    if (!stats.isFile()) return undefined;
    const named = await lstat(path);
    if (named.dev !== stats.dev || named.ino !== stats.ino) return undefined;
    return { bytes: await file.readFile(), stats };
  } catch (error) {
    if (linkOrGone(error)) return undefined;
    throw error;
  } finally {
    await file.close();
  }
}

export type WorkspaceVersions = ReturnType<typeof createWorkspaceVersions>;

/**
 * The workspace's app as versions of the project's app repository, made in the background while
 * the agent works. Unchanged files are not read again: their bytes are kept by their file
 * metadata until the file changes.
 */
export function createWorkspaceVersions(options: {
  workspace: string;
  repository: () => Promise<AppRepository>;
  author: { name: string; email: string };
}) {
  const { workspace } = options;
  const cache = new Map<string, Cached>();

  async function fingerprint(signal: AbortSignal) {
    const hash = createHash("sha256");
    await walk(
      workspace,
      await realpath(workspace),
      workspace,
      [],
      signal,
      async (_path, filepath, stats) => {
        hash.update(fingerprintLine(filepath, stats));
      },
    );
    return hash.digest("hex");
  }

  async function snapshot(signal: AbortSignal) {
    const tree = new Map<string, Uint8Array>();
    const executable = new Set<string>();
    const digests = new Map<string, string>();
    const meta = createHash("sha256");
    const content = createHash("sha256");
    let racyChanged = false;
    await walk(
      workspace,
      await realpath(workspace),
      workspace,
      [],
      signal,
      async (path, filepath, stats) => {
        let entry = cache.get(filepath);
        if (!entry || !sameMetadata(entry, stats)) {
          const previous = entry;
          const at = Date.now();
          const read = await readRegular(path);
          if (!read) return;
          const digest = digestOf(read.bytes);
          if (
            previous &&
            sameStatFields(previous, read.stats) &&
            previous.digest !== digest
          )
            racyChanged = true;
          entry = {
            ino: read.stats.ino,
            size: read.stats.size,
            mode: read.stats.mode,
            mtimeMs: read.stats.mtimeMs,
            ctimeMs: read.stats.ctimeMs,
            bytes: read.bytes,
            digest,
            at,
          };
          cache.set(filepath, entry);
        }
        tree.set(filepath, entry.bytes);
        // Any execute bit makes the file executable, as git records it, and a chmod alone is a
        // change worth a version.
        const runs = (entry.mode & 0o111) !== 0;
        if (runs) executable.add(filepath);
        digests.set(filepath, entry.digest);
        meta.update(fingerprintLine(filepath, entry));
        content.update(`${filepath}\0${entry.digest}\0${runs ? "x" : ""}\n`);
      },
    );
    for (const cached of cache.keys())
      if (!tree.has(cached)) cache.delete(cached);
    return {
      tree,
      executable,
      digests,
      files: meta.digest("hex"),
      content: content.digest("hex"),
      racyChanged,
    };
  }

  // The digests of the files main held at the last version this workspace made or read.
  let committed: Map<string, string> | undefined;
  async function mainDigests(repository: AppRepository) {
    if (committed) return committed;
    const main = await repository.read();
    committed = new Map(
      [...(main?.files ?? [])].map(([path, bytes]) => [path, digestOf(bytes)]),
    );
    return committed;
  }

  // The fingerprint a check passed on, or undefined once the check failed: its files are then an
  // edit, not a passed check.
  const passedFiles = async (checked: Promise<string>) => {
    try {
      return await checked;
    } catch (error) {
      log.debug("The check did not pass, so the files are an edit: {reason}", {
        reason: oneLine(error),
      });
      return undefined;
    }
  };

  // The workspace's content at its last version, and the commit of main that holds it.
  let versioned: string | undefined;
  let matched: string | undefined;

  // Commits the workspace when it differs from main. A workspace unchanged since its last version,
  // as after a read-only command, is left alone. A check's label names only a commit of the files
  // it passed on: unchanged since the check, and while read.
  async function version(
    reason: string,
    checked: Promise<string> | undefined,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    const snap = await snapshot(signal);
    if (snap.content === versioned) return undefined;
    const repository = await options.repository();
    const before = await mainDigests(repository);
    let label = EDIT;
    if (checked === undefined) label = reason;
    else if (
      !snap.racyChanged &&
      (await passedFiles(checked)) === snap.files &&
      (await fingerprint(signal)) === snap.files
    )
      label = reason;
    const { title, body } = summary(before, snap.digests);
    signal.throwIfAborted();
    const made = await repository.commit(
      snap.tree,
      `${label}: ${title}\n\n${body}\n`,
      options.author,
      { executable: snap.executable },
    );
    committed = snap.digests;
    versioned = snap.content;
    matched = made.version;
    return made.changed ? made.version : undefined;
  }

  // Aborts whatever version is running when the close stops waiting for it.
  const teardown = new AbortController();
  const versionSignal = () =>
    AbortSignal.any([AbortSignal.timeout(VERSION_MS), teardown.signal]);
  let running: Promise<void> | undefined;
  // The next version to make, and what waits on it: a request that arrives while one is queued
  // joins it.
  let queued:
    | {
        reason: string;
        checked: Promise<string> | undefined;
        made: PromiseWithResolvers<void>;
      }
    | undefined;
  let failure: string | undefined;
  let stopped = false;
  let heard = true;
  let draining = false;
  let lastCommit: string | undefined;
  let changedSinceVersion = false;
  const failed = (error: unknown) => {
    failure = oneLine(error);
    stopped = PERMANENT.test(failure);
    heard = false;
    log.error("Versioning the app failed: {reason}", {
      reason: failure,
      ...requestErrorMetadata(error),
    });
  };

  const drain = () => {
    if (running) return;
    running = (async () => {
      while (queued && !stopped) {
        const { reason, checked, made } = queued;
        queued = undefined;
        try {
          lastCommit =
            (await version(reason, checked, versionSignal())) ?? lastCommit;
          failure = undefined;
          changedSinceVersion = false;
        } catch (error) {
          failed(error);
        } finally {
          made.resolve();
        }
      }
      // oxlint-disable-next-line promise/prefer-await-to-then
    })().finally(() => {
      running = undefined;
      if (queued && !stopped) drain();
      else {
        queued?.made.resolve();
        queued = undefined;
      }
    });
  };

  // Settles once the requested version was made or failed, or at once when nothing is versioned.
  const schedule = (reason: string): Promise<void> => {
    if (stopped || draining) return Promise.resolve();
    changedSinceVersion = true;
    const made = queued?.made ?? Promise.withResolvers<void>();
    // The files the check passed on, as of the request it makes right after passing.
    const checked =
      reason === CHECK_PASSED ? fingerprint(versionSignal()) : undefined;
    // oxlint-disable-next-line promise/prefer-await-to-then
    checked?.catch(() => undefined);
    queued = { reason, checked, made };
    drain();
    return made.promise;
  };

  const idle = async () => {
    while (running) await running;
  };

  return {
    /**
     * Versions the workspace in the background; the caller never waits. Requests that arrive while
     * one runs collapse into one more run, labeled by the last of them. A failure is kept for
     * status and the next tool result; the next request retries it unless it is permanent.
     */
    schedule: (reason: string) => void schedule(reason),

    /**
     * Versions the files a check passed on and waits for that version alone: behind the one
     * running, if any, but never for one requested after it. A failure is told here rather than
     * with the next tool result.
     */
    async versionChecked(signal: AbortSignal) {
      if (draining)
        return {
          failure:
            "app_repository_closing: this run's app repository is closing",
          stopped: true,
        };
      await abortable(schedule(CHECK_PASSED), signal);
      if (!failure) return undefined;
      heard = true;
      return { failure, stopped };
    },

    status: () => ({
      state: running ? "versioning" : failure ? "failed" : "current",
      ...(lastCommit ? { commit: lastCommit } : {}),
      ...(failure ? { error: failure } : {}),
    }),

    /** The commit of main the workspace's files were last versioned as. */
    matched: () => matched,

    /** Whether the workspace's latest work reached the app repository. */
    saved: () =>
      running === undefined &&
      queued === undefined &&
      failure === undefined &&
      !changedSinceVersion,

    /** The latest failure as one line, once, for the next tool result. */
    unheard() {
      if (!failure || heard) return undefined;
      heard = true;
      return stopped
        ? `app_versioning_stopped: ${failure}; later changes in this run are not versioned`
        : `app_versioning_failed: ${failure}; the next change retries it`;
    },

    idle,

    /** Refuses further requests and lets the running and queued versions finish until signal aborts them. */
    async close(signal: AbortSignal) {
      draining = true;
      const stop = () => teardown.abort(signal.reason);
      signal.addEventListener("abort", stop, { once: true });
      try {
        await abortable(idle(), signal);
      } catch {
        stop();
      } finally {
        signal.removeEventListener("abort", stop);
      }
    },
  };
}
