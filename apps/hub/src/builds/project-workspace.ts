import { Database } from "bun:sqlite";
import fs from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type } from "arktype";
import git, { Errors } from "isomorphic-git";
import { hasCode } from "@intx/types/has-code";
import { readWorkflowChildEnvironment } from "../workflows/environment.ts";
import { createAppRepository, unrestoredMark } from "./app-repository.ts";
import {
  GroupRecord,
  groupMembers,
  hostBoot,
  isGroupGone,
} from "./posix-sandbox.ts";
import { pathExists } from "./app-workspace.ts";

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

export type WorkspaceLease =
  | {
      mode: "writable";
      /** The folder the run works in, by its real path. */
      workspace: string;
      /** Whether the run that wrote the workspace before this one never released it. */
      interrupted: boolean;
      /**
       * Told once the workspace was returned to main, or its return is recorded for a later run.
       * Until then a release keeps the record the interrupted run left.
       */
      markRecovered: () => void;
      /** Records the run that writes the workspace, by the id the hub knows it by. */
      recordRun: (runId: string) => Promise<void>;
    }
  | {
      mode: "read-only";
      /** A copy of the last saved version, by its real path. Nothing written to it is kept. */
      workspace: string;
    };

type HeldWriter = Extract<WorkspaceLease, { mode: "writable" }> & {
  release: (interrupted: boolean) => Promise<void>;
};

type HeldCopy = Extract<WorkspaceLease, { mode: "read-only" }> & {
  release: () => Promise<void>;
};

type LeaseOptions = {
  root: string;
  /** The run's own folder, which names the run and is never written. */
  run: string;
  writerWaitMs: number;
  signal: AbortSignal;
};

type ReclaimOptions = {
  waitMs: number;
  /** Aborted when the project is restored, which stops the wait and the removal. */
  signal: AbortSignal;
  /** Asked under both locks, since the project may have been restored during the wait. */
  stillArchived: () => Promise<boolean>;
};

// Each run's attempt to take the workspace while it is in flight, and its lease once it writes.
const leases = new Map<string, Promise<HeldWriter | HeldCopy>>();
// The copy a run reads while another run writes. It is kept apart from the leases so the run asks
// for the workspace again on its next call, and writes once the other run is gone.
const copies = new Map<string, HeldCopy>();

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

/**
 * Where a writing run's sandbox records each process group it starts, one file named by the
 * group's id, removed when the group's first process exits. The folder is beside the workspace,
 * out of the sandbox's reach.
 */
export const writerGroups = (workspace: string) =>
  join(dirname(workspace), "writer-groups");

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

async function awaitLock(file: string, deadline: number, signal: AbortSignal) {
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

// A copy of the last saved version that no run writes. Its caller holds the readers' lock for as
// long as the copy is read.
async function copySavedVersion(root: string) {
  const copy = join(root, "readers", crypto.randomUUID());
  const saved = join(copy, "workspace");
  const drop = () => rm(copy, { recursive: true, force: true });
  try {
    await writeSavedVersion(join(root, "app.git"), saved);
    await mkdir(saved, { recursive: true });
    return { workspace: await realpath(saved), drop };
  } catch (error) {
    await drop();
    throw error;
  }
}

// Whether the group that now has the record's id is the one put on record. Its leader, while it
// runs, started when the record says. Once the leader ended, the host gives its id to no other
// process while the group has members, so what is left is the leader's own descendants, none of
// which started before it.
function isRecordedGroup(record: typeof GroupRecord.infer) {
  const members = groupMembers(record.pgid);
  const leader = members.find((member) => member.pid === record.pgid);
  if (leader) return leader.started === record.started;
  const since = Date.parse(record.started);
  return (
    members.length > 0 &&
    members.every((member) => Date.parse(member.started) >= since)
  );
}

// A writer that was killed leaves the process groups its sandbox started running, since they are
// groups of their own, and they would go on writing under the next run. Each is stopped before the
// workspace is recovered.
async function stopStrayGroups(root: string) {
  const folder = writerGroups(join(root, "workspace"));
  let names: string[];
  try {
    names = await readdir(folder);
  } catch (error) {
    if (hasCode(error) && error.code === "ENOENT") return;
    throw error;
  }
  const boot = await hostBoot();
  // With no boot to compare, no record tells its group from another's, so each stays for a run
  // that can read the boot.
  if (boot === undefined) return;
  for (const name of names) {
    // A file of another name, such as one a file browser leaves, is no record.
    if (!/^\d+$/.test(name)) continue;
    const file = join(folder, name);
    const record = GroupRecord(await readFile(file, "utf8"));
    // The id of a group that is gone may since name a process that is not the writer's, so only
    // the group on record is stopped: the one under this boot whose leader started when it did.
    if (
      !(record instanceof type.errors) &&
      String(record.pgid) === name &&
      record.boot === boot &&
      isRecordedGroup(record)
    ) {
      try {
        process.kill(-record.pgid, "SIGKILL");
      } catch (error) {
        if (!isGroupGone(error)) throw error;
      }
    }
    await rm(file, { force: true });
  }
}

async function holdCopy(options: LeaseOptions): Promise<HeldCopy> {
  const { root, run } = options;
  const reading = lockReader(root);
  try {
    const copy = await copySavedVersion(root);
    return {
      mode: "read-only",
      workspace: copy.workspace,
      release: async () => {
        copies.delete(run);
        try {
          await copy.drop();
        } finally {
          reading.close();
        }
      },
    };
  } catch (error) {
    reading.close();
    throw error;
  }
}

async function hold(options: LeaseOptions): Promise<HeldWriter | HeldCopy> {
  const { root, run } = options;
  await mkdir(dirname(root), { recursive: true });
  const copy = copies.get(run);
  // A run that already reads a copy waited for the writer once, so it only looks again.
  let waitMs = options.writerWaitMs;
  if (copy) waitMs = 0;
  const lock = await awaitLock(
    writerLock(root),
    Date.now() + waitMs,
    options.signal,
  );
  if (!lock) {
    if (copy) return copy;
    const held = await holdCopy(options);
    copies.set(run, held);
    return held;
  }
  try {
    // Made only under the lock: an archive that held it before this run removed the folder.
    await mkdir(join(root, "workspace"), { recursive: true });
    const interrupted = await pathExists(unreleased(root));
    if (interrupted) await stopStrayGroups(root);
    let recovered = !interrupted;
    await writeFile(unreleased(root), "");
    return {
      mode: "writable",
      workspace: await realpath(join(root, "workspace")),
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

async function holdOnce(options: LeaseOptions) {
  try {
    const held = await hold(options);
    if (held.mode === "read-only") leases.delete(options.run);
    return held;
  } catch (error) {
    leases.delete(options.run);
    throw error;
  }
}

/**
 * Gives a run the project's workspace, the same one to each of the run's tools while it writes. A
 * run that starts while another holds the writer lock waits for it, since the run before may still
 * be closing, and after that reads a copy of the last saved version that it cannot change. Only a
 * writable lease is kept for the run: a run that reads a copy is given the workspace itself on a
 * later call, once the other run let go of it.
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
  const attempt = leases.get(run);
  leases.delete(run);
  try {
    // An attempt that was refused holds nothing, but the run may still read a copy from before it.
    const held = await attempt;
    if (held?.mode === "writable") await held.release(interrupted);
  } finally {
    // Read after the attempt settled, which is when a run's copy is put on record.
    await copies.get(run)?.release();
  }
}

/**
 * Reads the project's app from the hub, in the folder read is given. No archive can remove that
 * folder and no run can change it: the hub shares the readers' lock, which an archive needs alone,
 * and holds the writer lock for as long as read runs. While a run writes the workspace, or one that
 * was stopped mid-work left it half-written or still to be returned to main, read is given a copy
 * of the last saved version instead, so what it collects is never part one run's files and part
 * another's.
 */
export async function readingProjectWorkspace<T>(
  root: string,
  read: (workspace: string) => Promise<T>,
) {
  await mkdir(dirname(root), { recursive: true });
  const reading = lockReader(root);
  try {
    const idle = lockExclusive(writerLock(root));
    try {
      const workspace = join(root, "workspace");
      if (
        idle &&
        !(await pathExists(unreleased(root))) &&
        !(await pathExists(unrestoredMark(workspace)))
      )
        return await read(workspace);
    } finally {
      idle?.close();
    }
    const copy = await copySavedVersion(root);
    try {
      return await read(copy.workspace);
    } finally {
      await copy.drop();
    }
  } finally {
    reading.close();
  }
}

const reclaimedPrefix = (root: string) => `${basename(root)}.reclaiming-`;

// An archive that was stopped after it moved the folder aside never comes back for it, and the
// folder is no workspace any more, so the next archive of the project removes it.
async function removeReclaimed(root: string) {
  let names: string[];
  try {
    names = await readdir(dirname(root));
  } catch (error) {
    if (hasCode(error) && error.code === "ENOENT") return;
    throw error;
  }
  await Promise.all(
    names
      .filter((name) => name.startsWith(reclaimedPrefix(root)))
      .map((name) =>
        rm(join(dirname(root), name), { recursive: true, force: true }),
      ),
  );
}

/**
 * Refuses while a run still writes the workspace or reads a copy of it, so no run loses the folder
 * it works in, and while the workspace holds work the hub's repository lacks, so an archive never
 * removes the only copy of it. Nothing is removed once the project was restored.
 */
export async function reclaimProjectWorkspace(
  root: string,
  options: ReclaimOptions,
) {
  const { signal } = options;
  await removeReclaimed(root);
  if (!(await pathExists(root))) return;
  const deadline = Date.now() + options.waitMs;
  const writing = await awaitLock(writerLock(root), deadline, signal);
  if (!writing)
    throw new Error(`project_workspace_busy: a run still writes ${root}`);
  const reclaiming = join(
    dirname(root),
    `${reclaimedPrefix(root)}${crypto.randomUUID()}`,
  );
  try {
    const reading = await awaitLock(readerLock(root), deadline, signal);
    if (!reading)
      throw new Error(`project_workspace_busy: a run still reads ${root}`);
    try {
      const repository = createAppRepository({
        workspace: join(root, "workspace"),
        access: neverPushes,
        revoke: neverPushes,
        sign: neverPushes,
      });
      // A group a killed writer left running would go on writing a folder no run holds. It is
      // stopped before the look for unsaved work, so nothing writes after that look.
      await stopStrayGroups(root);
      if (await repository.unsaved())
        throw new Error(
          `project_workspace_unsaved: ${root} holds work the hub's repository lacks`,
        );
      // Stopping them takes time, and a restore during it must still find its folder.
      if (!(await options.stillArchived())) return;
      signal.throwIfAborted();
      // The folder leaves its place in one step, under both locks, so a removal that is cut short
      // never leaves half a workspace where the next run looks for one.
      await rename(root, reclaiming);
    } finally {
      reading.close();
    }
  } finally {
    writing.close();
  }
  await rm(reclaiming, { recursive: true, force: true });
}
