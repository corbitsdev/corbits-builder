import fs, { constants } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  rmdir,
  writeFile,
} from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { createHash } from "node:crypto";
import { dirname, join, relative } from "node:path";
import { type } from "arktype";
import git, { Errors, type HttpClient } from "isomorphic-git";
import http from "isomorphic-git/http/web";
import { createSSHSignature } from "@intx/crypto";
import { getLogger } from "@intx/log";
import { HUB_CREDENTIAL_HANDLE } from "@intx/types/credential-delivery";
import { hexDecode } from "@intx/types/hex";
import type { RuntimeCapabilities } from "@intx/types/runtime-capabilities";
import { ApprovedPackages } from "@corbits-builder/schemas/package-install";
import { INPUTS_DIRECTORY } from "../config/inputs.ts";
import { errorCode, requestErrorMetadata } from "../request-error.ts";
import { readWorkflowChildEnvironment } from "../workflows/environment.ts";
import { excludedFile as excludedSnapshotFile } from "@corbits-builder/schemas/app-files";
import { linkOrGone, pathExists, workspaceHoldsApp } from "./app-workspace.ts";
import {
  mediatedHttpJson,
  WorkflowHttpError,
  workflowHttpJson,
} from "@corbits-builder/plugin/http-json";

const AppPushAccess = type({
  path: "string",
  secret: "string",
  expiresAt: "string",
  author: { name: "string", email: "string" },
  runId: "string",
});
export type AppPushAccess = typeof AppPushAccess.infer & { url: string };

const MAIN = "refs/heads/main";
// The hub's main as of the last push from this git directory.
const PUSHED = "refs/remotes/origin/main";
// A token is renewed this long before it expires, so a push never starts on a token about to lapse.
const RENEW_BEFORE_MS = 10 * 60 * 1000;
const VERSION_MS = 120_000;
const REVOKE_MS = 10_000;
// Setup's clone is tried this many times, a second apart, before the workspace is seeded without it.
const CLONE_ATTEMPTS = 3;
const CLONE_RETRY_MS = 1000;
const LISTED_PATHS = 10;
// Failures that no change to the workspace can clear.
const PERMANENT =
  /^(app_workspace_stale|app_workspace_unrestored|app_main_diverged|sidecar_signing_key_missing):/;
// The label of a version requested after check-app passed, and the one it falls back to when the
// files changed since the check.
const CHECK_PASSED = "Check passed";
export const EDIT = "Edit";
// A pkt-line holds at most 65520 bytes: its 4-byte length, the band byte and the data.
const SIDE_BAND_DATA = 65515;
const log = getLogger(["corbits-builder", "hub", "app-repository"]);
// Installs and builds are rebuilt by setup and check-app, .builder and the inputs come from filed
// documents, and environment files may hold secrets; the hub's app kind refuses the first two and
// environment files in any letter case (hub-sessions app-kind.ts), whose module the sidecar's tools
// cannot load without the hub's database layer.
const EXCLUDED_DIRECTORIES = new Set([
  "node_modules",
  "dist",
  ".git",
  ".builder",
  INPUTS_DIRECTORY,
]);
const excludedDirectory = (name: string) =>
  EXCLUDED_DIRECTORIES.has(name.toLowerCase());
// The hub refuses every environment file, the example one included, so the repository drops what
// the app snapshot drops and .env.example as well.
const excludedFile = (name: string) =>
  name.toLowerCase().startsWith(".env") || excludedSnapshotFile(name);
// What no version holds and no check rebuilds: every file a version leaves out, such as an
// environment file, a key or a database, which may hold a person's secrets or data, and installed
// packages.
const protectedEntry = (name: string) =>
  excludedFile(name) || name.toLowerCase() === "node_modules";

/**
 * Marks a workspace being returned to main until its files are main's, so a run after one that
 * could not return it tries again before anything is committed.
 */
export const unrestoredMark = (workspace: string) =>
  join(dirname(workspace), "app.unrestored");

// Folders an app's tools fill again, so what they hold is no one's only copy.
const REBUILT_DIRECTORIES = new Set([".vite", "coverage", ".cache", "build"]);
const rebuiltDirectory = (name: string) =>
  excludedDirectory(name) || REBUILT_DIRECTORIES.has(name.toLowerCase());

// isomorphic-git's push always reads its result through GitSideBand.demux (index.js, _push), but
// Interchange's receive-pack answers raw report-status pkt-lines and advertises no side-band-64k
// (hub-api git-http/advertise-refs.ts:99), so the result is carried on band 1.
const hubHttp: HttpClient = {
  async request(request) {
    const response = await http.request(request);
    if (
      !request.url.endsWith("/git-receive-pack") ||
      response.statusCode !== 200 ||
      !response.body
    )
      return response;
    const chunks: Uint8Array[] = [];
    for await (const chunk of response.body) chunks.push(chunk);
    const report = Buffer.concat(chunks);
    const frames: Uint8Array[] = [];
    for (let offset = 0; offset < report.length; offset += SIDE_BAND_DATA) {
      const data = report.subarray(offset, offset + SIDE_BAND_DATA);
      frames.push(
        Buffer.from((data.length + 5).toString(16).padStart(4, "0")),
        Buffer.from([1]),
        data,
      );
    }
    return {
      ...response,
      body: (async function* () {
        yield* frames;
      })(),
    };
  },
};

// isomorphic-git's fetch and clone take no signal, so the signal ends their requests instead.
const stoppedBy = (signal: AbortSignal): HttpClient => ({
  request(request) {
    request.signal = signal;
    return http.request(request);
  },
});

// Stops the caller waiting on work once the signal aborts; the work itself goes on.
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

const oneLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error))
    .replace(/\s+/g, " ")
    .trim();

const appRepositoryPath = (scope: { tenantId: string; projectId: string }) =>
  "/api/tenants/" +
  encodeURIComponent(scope.tenantId) +
  "/projects/" +
  encodeURIComponent(scope.projectId) +
  "/app-repository";

/**
 * Push access to the coder's project app repository, minted by the hub for this run. The hub
 * answers the repository's path on its API origin; the hub credential pins that origin without
 * exposing it, so it is read from the answer's URL.
 */
export async function requestAppPushAccess(
  capabilities: RuntimeCapabilities,
  scope: { tenantId: string; projectId: string },
  signal: AbortSignal,
): Promise<AppPushAccess> {
  const credential = await capabilities
    .resolve("credentials")
    .resolve(HUB_CREDENTIAL_HANDLE);
  if (credential.kind !== "http")
    throw new WorkflowHttpError(undefined, "credential_kind");
  let origin: string | undefined;
  const access = AppPushAccess.assert(
    await mediatedHttpJson({
      credential: {
        ...credential,
        fetch: async (input, init) => {
          const response = await credential.fetch(input, init);
          origin = new URL(response.url).origin;
          return response;
        },
      },
      path: appRepositoryPath(scope),
      body: {},
      maxResponseBytes: 16384,
      signal,
    }),
  );
  return { ...access, url: new URL(access.path, origin).href };
}

/**
 * Ends this run's push access: the hub revokes its tokens and removes its grants. A run that has
 * already ended is answered 401, since Interchange deletes its run tokens and deactivates its
 * principal as it ends (hub-sessions workflow-run-terminal-projection.ts:110), and git-token-auth
 * refuses a deactivated principal's tokens; its push access is over already.
 */
export async function revokeAppPushAccess(
  capabilities: RuntimeCapabilities,
  scope: { tenantId: string; projectId: string },
  signal: AbortSignal,
) {
  try {
    await workflowHttpJson({
      capabilities,
      handle: HUB_CREDENTIAL_HANDLE,
      path: appRepositoryPath(scope) + "/revoke",
      body: {},
      maxResponseBytes: 1024,
      signal,
    });
  } catch (error) {
    if (error instanceof WorkflowHttpError && error.status === 401) return;
    throw error;
  }
}

/** The packages this run installs without asking, as the hub reads them from approved documents. */
export async function readApprovedPackages(
  capabilities: RuntimeCapabilities,
  scope: { tenantId: string; projectId: string },
  signal: AbortSignal,
) {
  return ApprovedPackages.assert(
    await workflowHttpJson({
      capabilities,
      handle: HUB_CREDENTIAL_HANDLE,
      path: appRepositoryPath(scope) + "/approved-packages",
      body: {},
      maxResponseBytes: 65_536,
      signal,
    }),
  );
}

/**
 * An SSH signature with the sidecar's key. Interchange hands the workflow child that key as
 * SIDECAR_SIGNING_* and signs a run's conversation commits with it (workflow-host
 * substrate-factory.ts createStepStorageSigner); the coder's tools run in that child.
 */
export async function signWithSidecarKey(payload: string) {
  const {
    SIDECAR_SIGNING_PUBLIC_KEY: publicKey,
    SIDECAR_SIGNING_PRIVATE_KEY: privateKey,
  } = readWorkflowChildEnvironment();
  if (!publicKey || !privateKey)
    throw new Error(
      "sidecar_signing_key_missing: SIDECAR_SIGNING_* is not set in this process",
    );
  return createSSHSignature(
    payload,
    hexDecode(privateKey),
    hexDecode(publicKey),
  );
}

type Blob = { mode: string; oid: string };
type Tree = Map<string, Blob | Tree>;
type FileMeta = {
  ino: number;
  size: number;
  mode: number;
  mtimeMs: number;
  ctimeMs: number;
};
type WorkspaceFile = FileMeta & { bytes: Buffer; executable: boolean };
type CachedBlob = FileMeta & {
  executable: boolean;
  oid: string;
  cachedAtMs: number;
};

// Re-hash files whose mtime/ctime sit within Git's 1s racy-clean window of when they were
// cached, so same-tick same-size rewrites (even on coarse-tick FS) never commit stale bytes.
const RACY_METADATA_WINDOW_MS = 1_000;

const sameStatFields = (cached: CachedBlob, stats: fs.Stats) =>
  cached.mtimeMs === stats.mtimeMs &&
  cached.size === stats.size &&
  cached.ino === stats.ino &&
  cached.mode === stats.mode &&
  cached.ctimeMs === stats.ctimeMs;

const sameMetadata = (cached: CachedBlob, stats: fs.Stats) =>
  sameStatFields(cached, stats) &&
  Math.max(stats.mtimeMs, stats.ctimeMs) <
    cached.cachedAtMs - RACY_METADATA_WINDOW_MS;

const fingerprintLine = (filepath: string, meta: FileMeta) =>
  `${filepath}\0${meta.ino}\0${meta.size}\0${meta.mode}\0${meta.mtimeMs}\0${meta.ctimeMs}\n`;

const contentLine = (filepath: string, entry: CachedBlob) =>
  `${filepath}\0${entry.executable ? "1" : "0"}\0${entry.oid}\n`;

export type AppRepository = ReturnType<typeof createAppRepository>;

/**
 * The workspace's app as signed commits on the project's hub repository. The git directory sits
 * beside the workspace, out of the sandbox's reach, and the push token lives only in this closure:
 * git sends it through onAuth, so no remote, URL or config file ever holds it.
 */
export function createAppRepository(options: {
  workspace: string;
  access: (signal: AbortSignal) => Promise<AppPushAccess>;
  revoke: (signal: AbortSignal) => Promise<unknown>;
  sign: (payload: string) => Promise<string>;
}) {
  const { workspace } = options;
  const gitdir = join(dirname(workspace), "app.git");
  // Marks a workspace setup seeded while the hub's main could not be cloned, so its files did not
  // come from main and are committed on top of it once the clone succeeds.
  const unattached = join(dirname(workspace), "app.unattached");
  const unrestored = unrestoredMark(workspace);
  let current: AppPushAccess | undefined;
  // The latest mint, which close waits out before it revokes.
  let minting: Promise<AppPushAccess> | undefined;
  // While closing, nothing new is scheduled; once the work under way drains, nothing mints access the
  // close would not revoke.
  let draining = false;
  let closed = false;
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>) => {
    // oxlint-disable-next-line promise/prefer-await-to-then
    const next = queue.then(work, work);
    // oxlint-disable-next-line promise/prefer-await-to-then
    queue = next.catch(() => undefined);
    return next;
  };
  const pushAccess = async (signal: AbortSignal) => {
    if (closed)
      throw new Error(
        "app_repository_closed: this run's app repository is closed",
      );
    if (
      !current ||
      Date.parse(current.expiresAt) - Date.now() < RENEW_BEFORE_MS
    ) {
      minting = options.access(signal);
      current = await minting;
    }
    return current;
  };
  const credentials = (secret: string) => () => ({
    username: "x-access-token",
    password: secret,
  });

  // Whether a directory's real location is still the one the walk reached it by.
  const inPlace = async (root: string, directory: string) =>
    (await realpath(directory)) === join(root, relative(workspace, directory));

  // Whether a file read through fd was the workspace's own: a directory swapped for a symlink
  // between the checks and the read could hand over a file from outside, such as /proc/self/environ.
  // Linux names the open file's real path. macOS's equivalent, fcntl F_GETPATH, is variadic, which
  // bun:ffi cannot call on arm64, so there the path and its directory are checked again instead.
  async function readInPlace(
    fd: number,
    root: string,
    path: string,
    opened: fs.Stats,
  ) {
    try {
      if (
        process.platform === "linux" &&
        (await readlink(`/proc/self/fd/${fd}`)) !==
          join(root, relative(workspace, path))
      )
        return false;
      const named = await lstat(path);
      if (named.dev !== opened.dev || named.ino !== opened.ino) return false;
      return await inPlace(root, dirname(path));
    } catch (error) {
      if (linkOrGone(error)) return false;
      throw error;
    }
  }

  // A regular file's bytes, opened without following a symlink; undefined when it was swapped for
  // something else or removed since it was listed. The sandbox writes the workspace, so O_NOFOLLOW
  // guards only the last component: the opened file must also be the one at its path, in a
  // directory that is still where the walk found it.
  async function readRegular(
    root: string,
    path: string,
    filepath: string,
  ): Promise<WorkspaceFile | undefined> {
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
      try {
        const named = await lstat(path);
        if (named.dev !== stats.dev || named.ino !== stats.ino)
          return undefined;
        if (!(await inPlace(root, dirname(path)))) return undefined;
      } catch (error) {
        if (linkOrGone(error)) return undefined;
        throw error;
      }
      const bytes = await file.readFile();
      if (!(await readInPlace(file.fd, root, path, stats)))
        throw new Error(
          `app_workspace_changed: ${filepath} moved while it was read`,
        );
      return {
        bytes,
        executable: (stats.mode & 0o111) !== 0,
        ino: stats.ino,
        size: stats.size,
        mode: stats.mode,
        mtimeMs: stats.mtimeMs,
        ctimeMs: stats.ctimeMs,
      };
    } finally {
      await file.close();
    }
  }

  // Visits each of the workspace's own files. A symlink is never followed or stored: it could carry
  // an outside file in, and the hub refuses one in a pushed tree. A directory is entered only while
  // it is still a directory whose real location is the one the walk reached it by.
  async function walk(
    root: string,
    directory: string,
    signal: AbortSignal,
    visit: (path: string, filepath: string) => Promise<void>,
  ) {
    signal.throwIfAborted();
    let entries;
    try {
      if (!(await lstat(directory)).isDirectory()) return;
      if (!(await inPlace(root, directory))) return;
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (linkOrGone(error)) return;
      throw error;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      signal.throwIfAborted();
      if (!entry.isDirectory() && !entry.isFile()) continue;
      if (
        entry.isDirectory()
          ? excludedDirectory(entry.name)
          : excludedFile(entry.name)
      )
        continue;
      const path = join(directory, entry.name);
      const filepath = relative(workspace, path);
      if (await git.isIgnored({ fs, dir: workspace, gitdir, filepath }))
        continue;
      if (entry.isDirectory()) await walk(root, path, signal, visit);
      else await visit(path, filepath);
    }
  }

  const blobCache = new Map<string, CachedBlob>();

  async function statRegular(path: string): Promise<fs.Stats | undefined> {
    try {
      const stats = await lstat(path);
      return stats.isFile() ? stats : undefined;
    } catch (error) {
      if (linkOrGone(error)) return undefined;
      throw error;
    }
  }

  async function fingerprint(signal: AbortSignal) {
    const hash = createHash("sha256");
    await walk(
      await realpath(workspace),
      workspace,
      signal,
      async (path, filepath) => {
        const stats = await statRegular(path);
        if (stats) hash.update(fingerprintLine(filepath, stats));
      },
    );
    return hash.digest("hex");
  }

  async function writeTree(tree: Tree): Promise<string> {
    const entries = [];
    for (const [path, child] of tree)
      entries.push(
        child instanceof Map
          ? {
              mode: "040000",
              path,
              oid: await writeTree(child),
              type: "tree" as const,
            }
          : { mode: child.mode, path, oid: child.oid, type: "blob" as const },
      );
    return git.writeTree({ fs, gitdir, tree: entries });
  }

  async function flatten(
    oid: string,
    prefix = "",
    into = new Map<string, string>(),
  ) {
    for (const entry of (await git.readTree({ fs, gitdir, oid })).tree) {
      const path = prefix + entry.path;
      if (entry.type === "tree") await flatten(entry.oid, path + "/", into);
      else into.set(path, entry.oid);
    }
    return into;
  }

  async function snapshot(signal: AbortSignal) {
    const root: Tree = new Map();
    const blobs = new Map<string, string>();
    const metaHash = createHash("sha256");
    const contentHash = createHash("sha256");
    const seen = new Set<string>();
    let racyChanged = false;
    const real = await realpath(workspace);
    await walk(real, workspace, signal, async (path, filepath) => {
      const stats = await statRegular(path);
      if (!stats) return;
      let entry = blobCache.get(filepath);
      if (!entry || !sameMetadata(entry, stats)) {
        const prev = entry;
        const readAtMs = Date.now();
        const file = await readRegular(real, path, filepath);
        if (!file) return;
        const oid = await git.writeBlob({ fs, gitdir, blob: file.bytes });
        if (prev && sameStatFields(prev, stats) && prev.oid !== oid)
          racyChanged = true;
        entry = {
          ino: file.ino,
          size: file.size,
          mode: file.mode,
          mtimeMs: file.mtimeMs,
          ctimeMs: file.ctimeMs,
          executable: file.executable,
          oid,
          cachedAtMs: readAtMs,
        };
        blobCache.set(filepath, entry);
      }
      seen.add(filepath);
      metaHash.update(fingerprintLine(filepath, entry));
      contentHash.update(contentLine(filepath, entry));
      blobs.set(filepath, entry.oid);
      const segments = filepath.split("/");
      let node = root;
      for (const segment of segments.slice(0, -1)) {
        let child = node.get(segment);
        if (!(child instanceof Map)) node.set(segment, (child = new Map()));
        node = child;
      }
      node.set(segments.at(-1)!, {
        mode: entry.executable ? "100755" : "100644",
        oid: entry.oid,
      });
    });
    for (const cached of blobCache.keys())
      if (!seen.has(cached)) blobCache.delete(cached);
    return {
      files: metaHash.digest("hex"),
      content: contentHash.digest("hex"),
      racyChanged,
      blobs,
      writeTree: () => writeTree(root),
    };
  }

  function summary(before: Map<string, string>, after: Map<string, string>) {
    const added = [...after.keys()].filter((path) => !before.has(path));
    const changed = [...after].filter(
      ([path, oid]) => before.has(path) && before.get(path) !== oid,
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

  async function headCommit() {
    const oid = await git.resolveRef({ fs, gitdir, ref: MAIN });
    return { oid, ...(await git.readCommit({ fs, gitdir, oid })).commit };
  }

  // Main's ref is written beside the refs and renamed into place, so a run stopped mid-write
  // leaves the ref it had, never an empty or cut one.
  async function writeMain(oid: string) {
    const staging = join(gitdir, `main.${crypto.randomUUID()}`);
    await writeFile(staging, `${oid}\n`);
    await rename(staging, join(gitdir, MAIN));
  }

  async function refOid(ref: string) {
    try {
      return await git.resolveRef({ fs, gitdir, ref });
    } catch (error) {
      if (error instanceof Errors.NotFoundError) return undefined;
      throw error;
    }
  }

  // The commit a ref names, or undefined when the ref is missing, empty or cut short, or names a
  // commit this git directory lacks.
  async function commitAt(ref: string) {
    try {
      const oid = await git.resolveRef({ fs, gitdir, ref });
      await git.readCommit({ fs, gitdir, oid });
      return oid;
    } catch (error) {
      if (error instanceof Errors.NotFoundError) return undefined;
      throw error;
    }
  }

  // Only a checkout writes the index, and every commit reads it, so an index that is cut short or
  // unreadable was left by a checkout that stopped mid-write and would fail every later version.
  // It is removed, for the next checkout to write whole, and the workspace is marked first, so it
  // is returned to main.
  async function repairIndex() {
    try {
      await git.listFiles({ fs, gitdir });
    } catch (error) {
      if (!(error instanceof Errors.InternalError)) throw error;
      await writeFile(unrestored, "");
      await rm(join(gitdir, "index"), { force: true });
    }
  }

  // Makes main name a commit again once its ref was damaged: the last version the hub is known to
  // hold, to which the workspace is then returned. With no such version the git directory is
  // dropped, so setup clones the hub's repository again. A git directory that stays has its index
  // checked as well. Tells whether there was no git directory, or it was kept, or dropped.
  async function repairMain(): Promise<"missing" | "kept" | "dropped"> {
    if (!(await pathExists(gitdir))) return "missing";
    if (!(await commitAt(MAIN))) {
      const pushed = await commitAt(PUSHED);
      if (pushed === undefined) {
        blobCache.clear();
        await rm(gitdir, { recursive: true, force: true });
        return "dropped";
      }
      await writeFile(unrestored, "");
      await writeMain(pushed);
    }
    await repairIndex();
    return "kept";
  }

  // Fits a workspace that already holds an app to the freshly cloned main. It keeps its files when
  // they are main's, when main is still the hub's genesis commit, whose .gitignore it gains, or when
  // setup seeded them while main could not be cloned, so the next version commits them on top of
  // main. Otherwise main holds versions the workspace did not start from: before the builder starts,
  // the workspace becomes main's checkout; after, nothing is committed over them.
  async function adopt(signal: AbortSignal, starting: boolean) {
    const head = await headCommit();
    if (head.parent.length === 0) {
      if (!(await pathExists(join(workspace, ".gitignore")))) {
        const { blob } = await git.readBlob({
          fs,
          gitdir,
          oid: head.oid,
          filepath: ".gitignore",
        });
        await writeFile(join(workspace, ".gitignore"), blob);
      }
      return;
    }
    const snap = await snapshot(signal);
    const tree = await snap.writeTree();
    if (tree === head.tree || (await pathExists(unattached))) return;
    if (!starting)
      throw new Error(
        `app_workspace_stale: the hub's main ${head.oid} holds versions this workspace did not start from, so its files are not committed over them`,
      );
    await checkOutMain(head.tree);
  }

  // Whether a folder holds installed packages or a file no version keeps, by the rule that tells
  // whether a workspace has unsaved work.
  async function holdsProtected(directory: string): Promise<boolean> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (protectedEntry(entry.name)) return true;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!rebuiltDirectory(entry.name) && (await holdsProtected(path)))
          return true;
        continue;
      }
      const filepath = relative(workspace, path);
      if (await git.isIgnored({ fs, dir: workspace, gitdir, filepath }))
        return true;
    }
    return false;
  }

  // Removes a folder that sits where main has a file, which the checkout refuses to replace. A
  // folder that holds files a version leaves out or installed packages stays, and the return to main
  // fails: they are in no version, so removing them could not be undone.
  async function removeFolder(path: string, filepath: string) {
    if (await holdsProtected(path))
      throw new Error(
        `app_workspace_protected: ${filepath} is a folder that holds files no version keeps or installed packages where main has a file, so it is not removed`,
      );
    await rm(path, { recursive: true });
  }

  // Puts main's .gitignore in a directory before anything there is judged by it. The one an
  // interrupted run left could name that run's own stray files, which would then stay.
  async function writeMainIgnore(
    directory: string,
    files: Map<string, string>,
  ) {
    const path = join(directory, ".gitignore");
    const filepath = relative(workspace, path);
    const oid = files.get(filepath);
    let present: fs.Stats | undefined;
    try {
      present = await lstat(path);
    } catch (error) {
      if (!linkOrGone(error)) throw error;
    }
    if (present?.isDirectory()) {
      if (oid === undefined) return;
      await removeFolder(path, filepath);
    } else if (present) await rm(path);
    if (oid === undefined) return;
    const { blob } = await git.readBlob({ fs, gitdir, oid });
    await writeFile(path, blob);
  }

  // Removes what main lacks from a directory. What no version holds, such as installed packages,
  // stays at any depth, by main's own .gitignore.
  async function clear(
    directory: string,
    files: Map<string, string>,
    folders: Set<string>,
  ) {
    await writeMainIgnore(directory, files);
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const filepath = relative(workspace, path);
      if (folders.has(filepath)) {
        if (entry.isDirectory()) await clear(path, files, folders);
        else await rm(path);
        continue;
      }
      if (files.has(filepath)) {
        if (entry.isDirectory()) await removeFolder(path, filepath);
        else if (!entry.isFile()) await rm(path);
        continue;
      }
      if (entry.isDirectory() && excludedDirectory(entry.name)) continue;
      if (entry.isFile() && excludedFile(entry.name)) continue;
      if (await git.isIgnored({ fs, dir: workspace, gitdir, filepath }))
        continue;
      if (!entry.isDirectory()) {
        await rm(path);
        continue;
      }
      await clear(path, files, folders);
      // A folder main lacks stays only while it still holds what no version holds.
      if ((await readdir(path)).length === 0) await rmdir(path);
    }
  }

  async function checkOutMain(tree: string) {
    const files = await flatten(tree);
    const folders = new Set<string>();
    for (const path of files.keys())
      for (let folder = dirname(path); folder !== "."; folder = dirname(folder))
        folders.add(folder);
    await clear(workspace, files, folders);
    await git.checkout({
      fs,
      dir: workspace,
      gitdir,
      ref: "main",
      force: true,
    });
  }

  // The fetch is waited out even once the signal ended its requests, so it never writes the git
  // directory after its caller returned.
  async function fetchMain(url: string, secret: string, signal: AbortSignal) {
    const { fetchHead } = await git.fetch({
      fs,
      http: stoppedBy(signal),
      gitdir,
      url,
      ref: "main",
      singleBranch: true,
      tags: false,
      onAuth: credentials(secret),
    });
    signal.throwIfAborted();
    return fetchHead;
  }

  // Versions the hub lacks stay while they build on the hub's main, for the next push to carry;
  // once the hub's main moved another way, main becomes the hub's. Returns whether main moved.
  async function follow(signal: AbortSignal) {
    const { url, secret } = await pushAccess(signal);
    const fetchHead = await fetchMain(url, secret, signal);
    const local = await git.resolveRef({ fs, gitdir, ref: MAIN });
    if (fetchHead === null || fetchHead === local) return false;
    if (
      await git.isDescendent({
        fs,
        gitdir,
        oid: local,
        ancestor: fetchHead,
        depth: -1,
      })
    )
      return false;
    // Marked first: a main that moved with no mark has the next run commit over it.
    await writeFile(unrestored, "");
    await writeMain(fetchHead);
    return true;
  }

  // Whether a folder holds a file no version keeps: one every version leaves out, such as an
  // environment file or a database, or one .gitignore leaves out, such as the app's own data. What
  // setup and the checks rebuild, and what filed documents hold, is not looked in.
  async function holdsUnversioned(directory: string): Promise<boolean> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!rebuiltDirectory(entry.name) && (await holdsUnversioned(path)))
          return true;
        continue;
      }
      if (excludedFile(entry.name)) return true;
      const filepath = relative(workspace, path);
      if (await git.isIgnored({ fs, dir: workspace, gitdir, filepath }))
        return true;
    }
    return false;
  }

  async function unsaved(signal: AbortSignal) {
    if (!(await pathExists(gitdir))) return workspaceHoldsApp(workspace);
    const head = await headCommit();
    // No record of a push is no version the hub is known to hold.
    if (head.oid !== (await refOid(PUSHED))) return true;
    const snap = await snapshot(signal);
    if ((await snap.writeTree()) !== head.tree) return true;
    // A file no version keeps has no copy on the hub either.
    return holdsUnversioned(workspace);
  }

  // The mark goes only once the files a version would hold are main's: a checkout that left a
  // stray file behind would otherwise have the next version commit it.
  async function restore(signal: AbortSignal) {
    await writeFile(unrestored, "");
    const head = await headCommit();
    const snap = await snapshot(signal);
    if ((await snap.writeTree()) !== head.tree) {
      await checkOutMain(head.tree);
      const returned = await snapshot(signal);
      if ((await returned.writeTree()) !== head.tree)
        throw new Error(
          `app_workspace_differs: the workspace still differs from main ${head.oid} after it was checked out`,
        );
    }
    await rm(unrestored);
  }

  // Makes the git directory a clone of the hub's main, once.
  async function attach(signal: AbortSignal, starting: boolean) {
    if (await pathExists(gitdir)) return;
    const { url, secret } = await pushAccess(signal);
    const seeded = await workspaceHoldsApp(workspace);
    // A clone that fails leaves part of a git directory, so it writes beside the git directory
    // until it completes. It is waited out even once the signal ended its requests, so it never
    // writes the workspace after its caller returned.
    const staging = `${gitdir}.${crypto.randomUUID()}`;
    try {
      await git.clone({
        fs,
        http: stoppedBy(signal),
        dir: workspace,
        gitdir: staging,
        url,
        ref: "main",
        singleBranch: true,
        noTags: true,
        noCheckout: seeded,
        onAuth: credentials(secret),
      });
      signal.throwIfAborted();
    } catch (error) {
      await rm(staging, { recursive: true, force: true });
      throw error;
    }
    await rename(staging, gitdir);
    try {
      if (seeded) await adopt(signal, starting);
      await rm(unattached, { force: true });
    } catch (error) {
      blobCache.clear();
      await rm(gitdir, { recursive: true, force: true });
      throw error;
    }
  }

  async function push(signal: AbortSignal) {
    const local = await git.resolveRef({ fs, gitdir, ref: MAIN });
    let pushed: string | undefined;
    try {
      pushed = await git.resolveRef({ fs, gitdir, ref: PUSHED });
    } catch (error) {
      // Pushing again is harmless and rewrites the ref; a broken repository fails the push itself.
      if (!(error instanceof Errors.NotFoundError))
        log.warn("Reading the last pushed version failed", {
          ...errorCode(error),
          ...requestErrorMetadata(error),
        });
    }
    if (local === pushed) return;
    const { url, secret } = await pushAccess(signal);
    try {
      await git.push({
        fs,
        http: hubHttp,
        gitdir,
        url,
        ref: MAIN,
        remoteRef: MAIN,
        onAuth: credentials(secret),
        signal,
      });
    } catch (error) {
      if (!(error instanceof Errors.PushRejectedError)) throw error;
      const fetchHead = await fetchMain(url, secret, signal);
      throw new Error(
        `app_main_diverged: the hub's main is at ${fetchHead}, which this workspace's main ${local} does not build on`,
      );
    }
    await git.writeRef({ fs, gitdir, ref: PUSHED, value: local, force: true });
  }

  // The workspace's fingerprint at its last version that reached the hub.
  let versioned: string | undefined;

  // The fingerprint a check passed on, or undefined once the check failed: its files are then an
  // edit, not a passed check.
  const passedFiles = async (checked: Promise<string>) => {
    try {
      return await checked;
    } catch (error) {
      log.debug("The check did not pass, so the files are an edit: {reason}", {
        reason: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    }
  };

  // Commits the workspace when it differs from main, then pushes main if the hub lacks it. A
  // workspace unchanged since its last version, as after a read-only command, is left alone. A
  // check's label names only a commit of the files it passed on: unchanged since the check, and
  // while read.
  const version = (
    reason: string,
    checked: Promise<string> | undefined,
    signal: AbortSignal,
  ): Promise<{ commit: string | undefined }> =>
    serial(async () => {
      await attach(signal, false);
      if (await pathExists(unrestored))
        throw new Error(
          "app_workspace_unrestored: the workspace is still to be returned to main's latest version, so its files are not committed over it",
        );
      const snap = await snapshot(signal);
      if (snap.content === versioned) return { commit: undefined };
      let created: string | undefined;
      const head = await headCommit();
      const tree = await snap.writeTree();
      if (tree !== head.tree) {
        let label = EDIT;
        if (checked === undefined) label = reason;
        else if (
          !snap.racyChanged &&
          (await passedFiles(checked)) === snap.files &&
          (await fingerprint(signal)) === snap.files
        )
          label = reason;
        const { author } = await pushAccess(signal);
        const { title, body } = summary(await flatten(head.tree), snap.blobs);
        const identity = {
          ...author,
          timestamp: Math.floor(Date.now() / 1000),
        };
        created = await git.commit({
          fs,
          gitdir,
          // Named so the commit never reads HEAD to find its branch; writeMain moves main.
          ref: MAIN,
          noUpdateBranch: true,
          tree,
          parent: [head.oid],
          author: identity,
          committer: identity,
          message: `${label}: ${title}\n\n${body}\n`,
          signingKey: "sshsig",
          onSign: async ({ payload }) => ({
            signature: await options.sign(payload),
          }),
        });
        await writeMain(created);
      }
      await push(signal);
      versioned = snap.content;
      return { commit: created };
    });

  // Aborts whatever version is running when teardown stops waiting for it.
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
  let lastCommit: string | undefined;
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
          const outcome = await version(reason, checked, versionSignal());
          lastCommit = outcome.commit ?? lastCommit;
          failure = undefined;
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

  // A failure here ends versioning for this run: the workspace's files are not main's, so a version
  // of them would be committed over versions they did not start from.
  const restoreKept = async (signal: AbortSignal) => {
    try {
      await serial(() => restore(signal));
    } catch (error) {
      failed(
        new Error(
          `app_workspace_unrestored: the workspace could not be returned to main's latest version, so its files are not committed over it: ${oneLine(error)}`,
          { cause: error },
        ),
      );
    }
  };

  // Setup's clone, or its fetch into a git directory kept from an earlier run, tried again after a
  // transient failure; it returns whether a kept main moved. Once every attempt failed, a workspace
  // setup is about to seed is marked as not from main.
  const prepare = async (signal: AbortSignal, kept: boolean) => {
    const stopping = AbortSignal.any([signal, teardown.signal]);
    for (let attempt = 1; ; attempt += 1) {
      const trying = AbortSignal.any([
        stopping,
        AbortSignal.timeout(VERSION_MS),
      ]);
      try {
        if (kept) return await follow(trying);
        await attach(trying, true);
        return false;
      } catch (error) {
        if (attempt === CLONE_ATTEMPTS || stopping.aborted) throw error;
      }
      await sleep(CLONE_RETRY_MS, undefined, { signal: stopping });
    }
  };

  return {
    /**
     * Makes the workspace a checkout of the hub repository's main before the builder starts. What
     * the run before left unsaved stays for this run's first version. It is dropped only when that
     * run was interrupted, so its files may be half-written, when main moved to versions the
     * workspace did not start from, or when an earlier run could not return it. The repository
     * being unavailable is a failure for status and the next tool result, never a thrown error: the
     * next version retries the clone. Returns whether the workspace was returned to main.
     */
    async prepare(signal: AbortSignal, interrupted: boolean) {
      // Recorded before anything else can fail, so the files stay marked until they are main's
      // however this preparation ends. A mark that cannot be written is thrown: nothing else
      // would tell the next run of the interruption once this run releases the workspace.
      if (interrupted) await serial(() => writeFile(unrestored, ""));
      let main: Awaited<ReturnType<typeof repairMain>>;
      try {
        main = await serial(repairMain);
      } catch (error) {
        failed(error);
        return false;
      }
      const unfinished = await pathExists(unrestored);
      let moved: boolean;
      try {
        moved = await serial(() => prepare(signal, main === "kept"));
      } catch (error) {
        failed(error);
        if (main === "kept") {
          if (unfinished) await restoreKept(signal);
          return unfinished;
        }
        try {
          // Files that are still to be returned to main keep their mark for the next run.
          if (await workspaceHoldsApp(workspace)) return false;
          // A workspace that holds no app has nothing to return to main.
          await rm(unrestored, { force: true });
          await mkdir(dirname(unattached), { recursive: true });
          await writeFile(unattached, "");
        } catch (marking) {
          failed(marking);
        }
        return false;
      }
      // A git directory that was dropped for its damaged main was cloned again, and the clone fits
      // the workspace to main. A fresh clone keeps the files of a workspace that was seeded without
      // it, so those of a run that was interrupted are still returned to main below.
      if (main !== "kept" && !unfinished) return main === "dropped";
      if (!(moved || unfinished)) return false;
      await restoreKept(signal);
      return true;
    },

    /**
     * Versions the workspace in the background; the caller never waits. Requests that arrive while
     * one runs collapse into one more run, labelled by the last of them. A failure is kept for
     * status and the next tool result. The next request retries a transient one, since a push
     * carries every commit the hub lacks, and an oversized workspace once its files change; a
     * permanent one ends versioning for this run.
     */
    schedule: (reason: string) => void schedule(reason),

    /**
     * Versions the files a check passed on and waits for that version alone: behind the one
     * running, if any, but never for one requested after it. The failure, if it did not reach the
     * hub, is told here rather than with the next tool result; it is told at once when versioning
     * has stopped for this run or its repository is closing, since nothing more reaches the hub.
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

    /** The latest failure as one line, once, for the next tool result. */
    unheard() {
      if (!failure || heard) return undefined;
      heard = true;
      return stopped
        ? `app_versioning_stopped: ${failure}; later changes in this run are not versioned`
        : `app_versioning_failed: ${failure}; the next change retries it`;
    },

    idle,

    /**
     * Whether the workspace holds files, or main holds versions, that the hub's repository lacks:
     * removing the workspace would then destroy the only copy of them. A file no version keeps,
     * such as a database or data .gitignore leaves out, counts; installed packages and builds do
     * not.
     */
    unsaved: () => serial(() => unsaved(versionSignal())),

    /**
     * Refuses further requests and lets setup, the running version and the queued one finish until
     * the signal aborts them, and waits for what it aborted to settle. Then it refuses push access
     * and gives up what this run was issued, if anything, within its own time limit.
     */
    async close(signal: AbortSignal) {
      draining = true;
      const stop = () => teardown.abort(signal.reason);
      signal.addEventListener("abort", stop, { once: true });
      const settled = async () => {
        await idle();
        await queue;
      };
      try {
        await abortable(settled(), signal);
      } catch (error) {
        if (!signal.aborted) throw error;
        stop();
        // What was stopped still writes the git directory until it settles, and the workspace is
        // released to the next run as soon as this returns.
        await settled();
      }
      closed = true;
      if (!minting) return;
      const revoking = AbortSignal.timeout(REVOKE_MS);
      try {
        await abortable(
          minting.catch(() => undefined),
          revoking,
        );
        await options.revoke(revoking);
        current = undefined;
      } catch (error) {
        log.error("Revoking app push access failed: {reason}", {
          reason: oneLine(error),
          ...requestErrorMetadata(error),
        });
      }
    },
  };
}
