import { Database } from "bun:sqlite";
import fs from "node:fs";
import {
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type } from "arktype";
import git, { Errors } from "isomorphic-git";
import { hasCode } from "@intx/types/has-code";
import { readWorkflowChildEnvironment } from "../workflows/environment.ts";
import { createAppRepository } from "./app-repository.ts";
import { pathExists } from "./workspace-paths.ts";

const WRITER_POLL_MS = 250;
// The time the run before may take to close: its last version and the return of its push access.
const WRITER_WAIT_MS = 30_000;
const FILE_MODES: Record<string, number> = { "100644": 0o644, "100755": 0o755 };

// The run that last wrote the workspace on this sidecar, as the hub knows it. The hub reads it to
// tell this sidecar's files from those of a run on another sidecar, and it outlives the run's own
// folder, which Interchange removes once the run is undeployed.
const WorkspaceRun = type({
  "+": "reject",
  runId: "string > 0",
  updatedAt: "string.date.iso",
});

export type WorkspaceLease = {
  /** The folder the run works in, by its real path. */
  workspace: string;
  writable: boolean;
  /** Whether the run that wrote the workspace before this one never released it. */
  interrupted: boolean;
  /**
   * Told once the workspace was returned to main, or its return is recorded for a later run. Until
   * then a release keeps the record the interrupted run left.
   */
  markRecovered: () => void;
  /** Records the run that writes the workspace, by the id the hub knows it by. */
  recordRun: (runId: string) => Promise<void>;
};

type HeldLease = WorkspaceLease & {
  release: (interrupted: boolean) => Promise<void>;
};

type LeaseOptions = {
  root: string;
  /** The run's own folder, which names the run and is never written. */
  run: string;
  writerWaitMs: number;
  signal: AbortSignal;
};

const leases = new Map<string, Promise<HeldLease>>();

// A run that reads a copy writes nothing, so it has no interruption to clear and is not the run
// the hub reads the workspace of.
const nothingToRecord = async () => undefined;

// An archive only reads the repository, so it holds no push access and signs nothing.
const neverPushes = async (): Promise<never> => {
  throw new Error("project_workspace_reclaim: an archive never pushes");
};

/**
 * A project's one app workspace on a sidecar, with its git directory, sandbox home and records.
 * The folder is named by the id's bytes in lowercase hex, so two ids that differ only in letter
 * case never share a folder or a lock on a file system that ignores case.
 */
export const projectWorkspaceRoot = (
  sidecarDataDir: string,
  projectId: string,
) =>
  join(
    sidecarDataDir,
    "project-workspaces",
    Buffer.from(projectId, "utf8").toString("hex"),
  );

export const projectWorkspace = (sidecarDataDir: string, projectId: string) =>
  join(projectWorkspaceRoot(sidecarDataDir, projectId), "workspace");

// A writing run leaves this record until it releases the workspace, so the run after one that
// crashed or was stopped mid-work knows the files may be half-written.
const unreleased = (root: string) => join(root, "unreleased");
const workspaceRun = (root: string) => join(root, "workspace-run.json");

// The lock files sit beside the project's folder and are never removed, so a run that starts and
// an archive that removes the folder always contend for the same files.
const writerLock = (root: string) => `${root}.lock`;
const readerLock = (root: string) => `${root}.readers.lock`;

// A SQLite transaction is the lock Bun has that the kernel releases when its process dies.
function lockExclusive(file: string) {
  const lock = new Database(file);
  try {
    lock.run("BEGIN EXCLUSIVE");
  } catch (error) {
    lock.close();
    if (hasCode(error) && error.code === "SQLITE_BUSY") return undefined;
    throw error;
  }
  return lock;
}

async function awaitLock(
  file: string,
  deadline: number,
  signal: AbortSignal | undefined,
) {
  let lock = lockExclusive(file);
  while (!lock && Date.now() < deadline) {
    await sleep(WRITER_POLL_MS, undefined, { signal });
    lock = lockExclusive(file);
  }
  return lock;
}

// Every reading run shares this lock while it reads its copy, and an archive needs it alone, so
// no copy is removed under a run. The transaction's first read is what takes the lock.
function lockReader(root: string) {
  const lock = new Database(readerLock(root));
  try {
    lock.run("BEGIN");
    lock.query("SELECT count(*) FROM sqlite_schema").get();
  } catch (error) {
    lock.close();
    if (hasCode(error) && error.code === "SQLITE_BUSY")
      throw new Error(
        `project_workspace_busy: an archive is removing ${root}`,
        { cause: error },
      );
    throw error;
  }
  return lock;
}

// Written beside its place and renamed over it, so the hub never reads half a record.
async function recordWorkspaceRun(root: string, runId: string) {
  const record = WorkspaceRun.assert({
    runId,
    updatedAt: new Date().toISOString(),
  });
  const staging = `${workspaceRun(root)}.${crypto.randomUUID()}`;
  await writeFile(staging, JSON.stringify(record));
  await rename(staging, workspaceRun(root));
}

/** The run that last wrote the project's workspace on this sidecar, or undefined when none did. */
export async function readWorkspaceRun(root: string) {
  let text: string;
  try {
    text = await readFile(workspaceRun(root), "utf8");
  } catch (error) {
    if (hasCode(error) && error.code === "ENOENT") return undefined;
    throw error;
  }
  return WorkspaceRun.assert(JSON.parse(text)).runId;
}

async function writeTree(gitdir: string, oid: string, directory: string) {
  await mkdir(directory, { recursive: true });
  for (const entry of (await git.readTree({ fs, gitdir, oid })).tree) {
    const path = join(directory, entry.path);
    if (entry.type === "tree") {
      await writeTree(gitdir, entry.oid, path);
      continue;
    }
    const mode = FILE_MODES[entry.mode];
    if (mode === undefined) continue;
    const { blob } = await git.readBlob({ fs, gitdir, oid: entry.oid });
    await writeFile(path, blob, { mode });
  }
}

// Written from main's tree so the writer's index is never touched; nothing while the project has
// no version yet.
async function writeSavedVersion(gitdir: string, directory: string) {
  let oid: string;
  try {
    oid = await git.resolveRef({ fs, gitdir, ref: "refs/heads/main" });
  } catch (error) {
    if (error instanceof Errors.NotFoundError) return;
    throw error;
  }
  await writeTree(gitdir, oid, directory);
}

async function hold(options: LeaseOptions): Promise<HeldLease> {
  const { root } = options;
  await mkdir(dirname(root), { recursive: true });
  const lock = await awaitLock(
    writerLock(root),
    Date.now() + options.writerWaitMs,
    options.signal,
  );
  if (lock) {
    try {
      // Made only under the lock: an archive that held it before this run removed the folder.
      await mkdir(join(root, "workspace"), { recursive: true });
      const interrupted = await pathExists(unreleased(root));
      let recovered = !interrupted;
      await writeFile(unreleased(root), "");
      return {
        workspace: await realpath(join(root, "workspace")),
        writable: true,
        interrupted,
        markRecovered: () => {
          recovered = true;
        },
        recordRun: (runId) => recordWorkspaceRun(root, runId),
        release: async (interruptedNow) => {
          try {
            if (!interruptedNow && recovered)
              await rm(unreleased(root), { force: true });
          } finally {
            lock.close();
          }
        },
      };
    } catch (error) {
      lock.close();
      throw error;
    }
  }
  const reading = lockReader(root);
  const copy = join(root, "readers", crypto.randomUUID());
  const saved = join(copy, "workspace");
  const drop = async () => {
    try {
      await rm(copy, { recursive: true, force: true });
    } finally {
      reading.close();
    }
  };
  try {
    await writeSavedVersion(join(root, "app.git"), saved);
    await mkdir(saved, { recursive: true });
    return {
      workspace: await realpath(saved),
      writable: false,
      interrupted: false,
      markRecovered: nothingToRecord,
      recordRun: nothingToRecord,
      release: drop,
    };
  } catch (error) {
    await drop();
    throw error;
  }
}

async function holdOnce(options: LeaseOptions) {
  try {
    return await hold(options);
  } catch (error) {
    leases.delete(options.run);
    throw error;
  }
}

/**
 * Gives a run the project's workspace, the same one to each of the run's tools. A run that starts
 * while another holds the writer lock waits for it, since the run before may still be closing, and
 * after that reads a copy of the last saved version that it cannot change.
 */
export function leaseProjectWorkspace(
  options: LeaseOptions,
): Promise<WorkspaceLease> {
  let held = leases.get(options.run);
  if (!held) {
    held = holdOnce(options);
    leases.set(options.run, held);
  }
  return held;
}

export function leaseRunWorkspace(
  run: string,
  projectId: string,
  signal: AbortSignal,
) {
  const { SIDECAR_DATA_DIR: dataDir } = readWorkflowChildEnvironment();
  if (!dataDir)
    throw new Error(
      "sidecar_data_dir_missing: SIDECAR_DATA_DIR is not set in this process",
    );
  return leaseProjectWorkspace({
    root: projectWorkspaceRoot(dataDir, projectId),
    run,
    writerWaitMs: WRITER_WAIT_MS,
    signal,
  });
}

/** A run that was interrupted leaves its record, so the next run returns the workspace to main. */
export async function releaseProjectWorkspace(
  run: string,
  interrupted: boolean,
) {
  const held = leases.get(run);
  if (!held) return;
  leases.delete(run);
  await (await held).release(interrupted);
}

/**
 * Reads the project's workspace from the hub while no archive can remove it: the hub shares the
 * readers' lock for as long as read runs, and an archive needs that lock alone.
 */
export async function readingProjectWorkspace<T>(
  root: string,
  read: () => Promise<T>,
) {
  await mkdir(dirname(root), { recursive: true });
  const reading = lockReader(root);
  try {
    return await read();
  } finally {
    reading.close();
  }
}

/**
 * Refuses while a run still writes the workspace or reads a copy of it, so no run loses the folder
 * it works in, and while the workspace holds work the hub's repository lacks, so an archive never
 * removes the only copy of it.
 */
export async function reclaimProjectWorkspace(root: string, waitMs: number) {
  if (!(await pathExists(root))) return;
  const deadline = Date.now() + waitMs;
  const writing = await awaitLock(writerLock(root), deadline, undefined);
  if (!writing)
    throw new Error(`project_workspace_busy: a run still writes ${root}`);
  try {
    const reading = await awaitLock(readerLock(root), deadline, undefined);
    if (!reading)
      throw new Error(`project_workspace_busy: a run still reads ${root}`);
    try {
      const repository = createAppRepository({
        workspace: join(root, "workspace"),
        access: neverPushes,
        revoke: neverPushes,
        sign: neverPushes,
      });
      if (await repository.unsaved())
        throw new Error(
          `project_workspace_unsaved: ${root} holds work the hub's repository lacks`,
        );
      await rm(root, { recursive: true, force: true });
    } finally {
      reading.close();
    }
  } finally {
    writing.close();
  }
}
