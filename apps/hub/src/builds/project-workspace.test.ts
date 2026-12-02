import { afterAll, expect, test } from "bun:test";
import fs from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import git from "isomorphic-git";
import { unrestoredMark } from "./app-repository.ts";
import {
  groupMembers,
  hostBoot,
  isGroupGone,
  processStart,
} from "./posix-sandbox.ts";
import {
  leaseProjectWorkspace,
  projectWorkspace,
  projectWorkspaceRoot,
  readingProjectWorkspace,
  readWorkspaceRun,
  reclaimProjectWorkspace,
  releaseProjectWorkspace,
  writerGroups,
  type WorkspaceLease,
} from "./project-workspace.ts";

const roots: string[] = [];
afterAll(() =>
  Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))),
);

// A sidecar data folder holding one project's workspace, with one version saved on main.
async function project() {
  const dataDir = await realpath(
    await mkdtemp(join(tmpdir(), "sb-project-workspace-")),
  );
  roots.push(dataDir);
  const root = projectWorkspaceRoot(dataDir, "project/1");
  const workspace = projectWorkspace(dataDir, "project/1");
  const gitdir = join(root, "app.git");
  await mkdir(workspace, { recursive: true });
  await git.init({ fs, dir: workspace, gitdir, defaultBranch: "main" });
  await writeFile(join(workspace, "app.ts"), "saved");
  await writeFile(join(workspace, ".gitignore"), "server/data/\n");
  await git.add({
    fs,
    dir: workspace,
    gitdir,
    filepath: ["app.ts", ".gitignore"],
  });
  const saved = await git.commit({
    fs,
    gitdir,
    message: "Start",
    author: { name: "coder", email: "coder@example.test" },
  });
  // The hub's repository holds that version.
  await git.writeRef({
    fs,
    gitdir,
    ref: "refs/remotes/origin/main",
    value: saved,
  });
  const lease = (run: string, writerWaitMs: number) =>
    leaseProjectWorkspace({
      root,
      run,
      writerWaitMs,
      signal: new AbortController().signal,
    });
  const reclaim = (waitMs: number) =>
    reclaimProjectWorkspace(root, {
      waitMs,
      signal: new AbortController().signal,
      stillArchived: async () => true,
    });
  return { dataDir, root, workspace, lease, reclaim };
}

// The lease of a run that no other run keeps from writing.
async function writing(
  lease: (run: string, writerWaitMs: number) => Promise<WorkspaceLease>,
) {
  const held = await lease("run", 0);
  if (held.mode !== "writable") throw new Error("workspace_not_writable");
  return held;
}

test("a run is given the project's workspace whatever its own folder holds, and again when it starts again", async () => {
  const { dataDir, workspace, lease } = await project();
  const run = join(dataDir, "runs", "first", "workspace");
  await mkdir(run, { recursive: true });
  await writeFile(join(run, "left-by-a-tool.txt"), "kept");

  const first = await lease(run, 0);
  expect(await lease(run, 0)).toBe(first);
  await releaseProjectWorkspace(run, false);
  const respawned = await lease(run, 0);

  expect({
    first: [first.mode, first.workspace],
    respawned: [respawned.mode, respawned.workspace],
    runFolder: fs.lstatSync(run).isDirectory(),
    runFiles: await readdir(run),
  }).toEqual({
    first: ["writable", workspace],
    respawned: ["writable", workspace],
    runFolder: true,
    runFiles: ["left-by-a-tool.txt"],
  });
  await releaseProjectWorkspace(run, false);
});

test("a run that starts while another writes the project reads one copy of its last saved version, and is given the workspace itself once the other run let go", async () => {
  const { root, workspace, lease } = await project();
  await lease("first", 0);
  await writeFile(join(workspace, "app.ts"), "unsaved");

  const reader = await lease("second", 0);
  const read = await readFile(join(reader.workspace, "app.ts"), "utf8");
  const again = await lease("second", 0);
  await releaseProjectWorkspace("first", false);
  const writer = await lease("second", 0);

  expect({
    reader: [reader.mode, read],
    again: [again.mode, again.workspace],
    writer: [writer.mode, writer.workspace],
  }).toEqual({
    reader: ["read-only", "saved"],
    again: ["read-only", reader.workspace],
    writer: ["writable", workspace],
  });

  await releaseProjectWorkspace("second", false);
  expect(await readdir(join(root, "readers"))).toEqual([]);
  // The release let go of the writer lock too, so the next run writes.
  expect((await lease("third", 0)).mode).toBe("writable");
  await releaseProjectWorkspace("third", false);
});

test("a run waits for the writer before it settles for a copy", async () => {
  const { workspace, lease } = await project();
  await lease("first", 0);
  const waiting = lease("second", 5000);
  await Bun.sleep(100);
  await releaseProjectWorkspace("first", false);

  const next = await waiting;
  expect([next.mode, next.workspace]).toEqual(["writable", workspace]);
  await releaseProjectWorkspace("second", false);
});

test("every run after one that was interrupted is told so until one of them returned the workspace to main", async () => {
  const { lease } = await project();

  const first = await writing(lease);
  await releaseProjectWorkspace("run", true);
  // A run that only read a design never opened the workspace, so it returned nothing to main.
  const neverOpened = await writing(lease);
  await releaseProjectWorkspace("run", false);
  const recovering = await writing(lease);
  recovering.markRecovered();
  await releaseProjectWorkspace("run", false);
  const afterRecovered = await writing(lease);
  await releaseProjectWorkspace("run", false);

  expect([
    first.interrupted,
    neverOpened.interrupted,
    recovering.interrupted,
    afterRecovered.interrupted,
  ]).toEqual([false, true, true, false]);
});

// Puts a process group on record as the writer's sandbox does, with what tells it from another.
async function recordGroup(
  workspace: string,
  pgid: number,
  told: { boot: string | undefined; started: string },
) {
  await mkdir(writerGroups(workspace), { recursive: true });
  await writeFile(
    join(writerGroups(workspace), String(pgid)),
    JSON.stringify({ pgid, boot: told.boot, started: told.started }),
  );
}

test("a process group the writer before left running is stopped before the next run takes the workspace", async () => {
  const { workspace, lease } = await project();
  await writing(lease);
  const stray = Bun.spawn(["sleep", "60"], { detached: true });
  await recordGroup(workspace, stray.pid, {
    boot: await hostBoot(),
    started: processStart(stray.pid),
  });
  // The writer was killed: it never released the workspace, and the kernel freed its lock.
  await releaseProjectWorkspace("run", true);

  await writing(lease);

  await stray.exited;
  expect({
    signal: stray.signalCode,
    records: await readdir(writerGroups(workspace)),
  }).toEqual({ signal: "SIGKILL", records: [] });
  await releaseProjectWorkspace("run", false);
});

function stopGroup(pgid: number) {
  try {
    process.kill(-pgid, "SIGKILL");
  } catch (error) {
    if (!isGroupGone(error)) throw error;
  }
}

test("what a recorded group's leader left running when it ended is stopped before the next run takes the workspace", async () => {
  const { workspace, lease } = await project();
  await writing(lease);
  // The leader starts a process in its own group, then ends once its input closes.
  const leader = Bun.spawn(["sh", "-c", "sleep 60 & read line"], {
    detached: true,
    stdin: "pipe",
  });
  try {
    await recordGroup(workspace, leader.pid, {
      boot: await hostBoot(),
      started: processStart(leader.pid),
    });
    leader.stdin.end();
    await leader.exited;
    const left = groupMembers(leader.pid).length;
    await releaseProjectWorkspace("run", true);

    await writing(lease);
    for (let tries = 0; tries < 20 && groupMembers(leader.pid).length; tries++)
      await Bun.sleep(100);

    expect({ left, running: groupMembers(leader.pid) }).toEqual({
      left: 1,
      running: [],
    });
  } finally {
    stopGroup(leader.pid);
    await releaseProjectWorkspace("run", false);
  }
});

test("a record whose boot or start is not the running group's stops no process, and a file that is no record stays", async () => {
  const { workspace, lease } = await project();
  await writing(lease);
  const otherBoot = Bun.spawn(["sleep", "60"], { detached: true });
  const otherStart = Bun.spawn(["sleep", "60"], { detached: true });
  const unreadable = Bun.spawn(["sleep", "60"], { detached: true });
  const bystanders = [otherBoot, otherStart, unreadable];
  try {
    await recordGroup(workspace, otherBoot.pid, {
      boot: "another boot",
      started: processStart(otherBoot.pid),
    });
    await recordGroup(workspace, otherStart.pid, {
      boot: await hostBoot(),
      started: "Thu Jan  1 00:00:00 1970",
    });
    // A record as the sandbox wrote it before it held what tells a group from another.
    await writeFile(join(writerGroups(workspace), String(unreadable.pid)), "");
    await writeFile(join(writerGroups(workspace), ".DS_Store"), "");
    await releaseProjectWorkspace("run", true);

    const next = await writing(lease);
    await Bun.sleep(100);

    expect({
      interrupted: next.interrupted,
      stopped: bystanders.map((process) => process.killed),
      records: await readdir(writerGroups(workspace)),
    }).toEqual({
      interrupted: true,
      stopped: [false, false, false],
      records: [".DS_Store"],
    });
  } finally {
    for (const process of bystanders) process.kill("SIGKILL");
    await releaseProjectWorkspace("run", false);
  }
});

test("project ids that differ only in letter case get their own lowercase folders and locks", () => {
  const upper = projectWorkspaceRoot("/data", "Demo");
  const lower = projectWorkspaceRoot("/data", "demo");

  expect(upper.toLowerCase()).not.toBe(lower.toLowerCase());
  expect([upper, lower]).toEqual([upper.toLowerCase(), lower.toLowerCase()]);
  expect(projectWorkspace("/data", "Demo")).toBe(join(upper, "workspace"));
});

test("the run that writes the workspace is on record after its lease is released", async () => {
  const { root, lease } = await project();
  expect(await readWorkspaceRun(root)).toBeUndefined();

  const writer = await writing(lease);
  await writer.recordRun("run-1");
  await releaseProjectWorkspace("run", false);

  expect(await readWorkspaceRun(root)).toBe("run-1");
});

test("the hub reads the workspace itself while no run can start to write it, and no archive removes it meanwhile", async () => {
  const { root, workspace, lease, reclaim } = await project();
  await writeFile(join(workspace, "app.ts"), "unsaved");

  const read = await readingProjectWorkspace(root, async (dir) => {
    await expect(reclaim(0)).rejects.toThrow(/^project_workspace_busy:/);
    const starting = await lease("run", 0);
    return {
      dir,
      read: await readFile(join(dir, "app.ts"), "utf8"),
      starting: starting.mode,
    };
  });
  await releaseProjectWorkspace("run", false);

  expect(read).toEqual({
    dir: workspace,
    read: "unsaved",
    starting: "read-only",
  });
});

test("the hub reads a copy of the last saved version while a run writes, after one was stopped mid-work, or while unrestored", async () => {
  const { root, workspace, lease } = await project();
  const readApp = () =>
    readingProjectWorkspace(root, async (dir) => ({
      live: dir === workspace,
      read: await readFile(join(dir, "app.ts"), "utf8"),
    }));
  await lease("run", 0);
  await writeFile(join(workspace, "app.ts"), "half-writ");

  const whileWritten = await readApp();
  await releaseProjectWorkspace("run", true);
  const afterStopped = await readApp();

  const recovering = await writing(lease);
  recovering.markRecovered();
  await releaseProjectWorkspace("run", false);
  await writeFile(unrestoredMark(workspace), "");
  const whileUnrestored = await readApp();

  expect({ whileWritten, afterStopped, whileUnrestored }).toEqual({
    whileWritten: { live: false, read: "saved" },
    afterStopped: { live: false, read: "saved" },
    whileUnrestored: { live: false, read: "saved" },
  });
  expect(await readdir(join(root, "readers"))).toEqual([]);
});

test("an archived project's workspace stays while busy or holding unsaved, protected, or gitignored data, and is removed once clean", async () => {
  const { root, workspace, lease, reclaim } = await project();
  await lease("first", 0);
  await expect(reclaim(0)).rejects.toThrow(
    /^project_workspace_busy: a run still writes/,
  );

  const reader = await lease("second", 0);
  await releaseProjectWorkspace("first", false);
  await expect(reclaim(0)).rejects.toThrow(
    /^project_workspace_busy: a run still reads/,
  );
  expect(fs.existsSync(join(reader.workspace, "app.ts"))).toBe(true);
  await releaseProjectWorkspace("second", false);

  await writeFile(join(workspace, "app.ts"), "unsaved");
  await expect(reclaim(0)).rejects.toThrow(/^project_workspace_unsaved:/);
  expect(await readFile(join(workspace, "app.ts"), "utf8")).toBe("unsaved");
  await writeFile(join(workspace, "app.ts"), "saved");

  await mkdir(join(workspace, "data"));
  await writeFile(join(workspace, "data", "app.db"), "rows");
  // Installed packages are rebuilt, whatever they hold.
  await mkdir(join(workspace, "node_modules", "pkg"), { recursive: true });
  await writeFile(join(workspace, "node_modules", "pkg", "cache.db"), "");
  await expect(reclaim(0)).rejects.toThrow(/^project_workspace_unsaved:/);
  expect(await readFile(join(workspace, "data", "app.db"), "utf8")).toBe(
    "rows",
  );
  await rm(join(workspace, "data"), { recursive: true });

  const records = join(workspace, "server", "data", "records.json");
  await mkdir(join(workspace, "server", "data"), { recursive: true });
  await writeFile(records, "[1]");
  await expect(reclaim(0)).rejects.toThrow(/^project_workspace_unsaved:/);
  expect(await readFile(records, "utf8")).toBe("[1]");
  await rm(join(workspace, "server"), { recursive: true });

  await reclaim(0);
  expect(fs.existsSync(root)).toBe(false);
});

test("an archive removes the workspace whole, leaving nothing of it beside the locks", async () => {
  const { dataDir, reclaim } = await project();

  await reclaim(0);

  expect(
    (await readdir(join(dataDir, "project-workspaces"))).filter(
      (name) => !name.endsWith(".lock"),
    ),
  ).toEqual([]);
});

test("an archive stops a process group the writer before left running", async () => {
  const { workspace, lease, reclaim } = await project();
  await writing(lease);
  const stray = Bun.spawn(["sleep", "60"], { detached: true });
  try {
    await recordGroup(workspace, stray.pid, {
      boot: await hostBoot(),
      started: processStart(stray.pid),
    });
    // The writer was killed: it never released the workspace, and the kernel freed its lock.
    await releaseProjectWorkspace("run", true);

    await reclaim(0);

    await stray.exited;
    expect(stray.signalCode).toBe("SIGKILL");
  } finally {
    stopGroup(stray.pid);
  }
});

test("a project restored while its archive waits for a run keeps its workspace, whether the restore stops the wait or is only found once the run let go", async () => {
  const { root, workspace, lease } = await project();
  await lease("run", 0);
  const restored = new AbortController();
  const waiting = reclaimProjectWorkspace(root, {
    waitMs: 5000,
    signal: restored.signal,
    stillArchived: async () => true,
  });
  await Bun.sleep(100);
  restored.abort();
  await expect(waiting).rejects.toThrow("aborted");
  await releaseProjectWorkspace("run", false);

  await reclaimProjectWorkspace(root, {
    waitMs: 0,
    signal: new AbortController().signal,
    stillArchived: async () => false,
  });

  expect(await readFile(join(workspace, "app.ts"), "utf8")).toBe("saved");
});

test("a project restored while its archive stops what the writer left keeps its workspace", async () => {
  const { root, workspace, lease } = await project();
  await writing(lease);
  const stray = Bun.spawn(["sleep", "60"], { detached: true });
  try {
    await recordGroup(workspace, stray.pid, {
      boot: await hostBoot(),
      started: processStart(stray.pid),
    });
    await releaseProjectWorkspace("run", true);

    await reclaimProjectWorkspace(root, {
      waitMs: 0,
      signal: new AbortController().signal,
      // The stop removes the group's record, and the project is restored by then.
      stillArchived: async () =>
        fs.existsSync(join(writerGroups(workspace), String(stray.pid))),
    });

    expect(await readFile(join(workspace, "app.ts"), "utf8")).toBe("saved");
  } finally {
    stopGroup(stray.pid);
  }
});

test("an archive removes the folder that one before it moved aside and was stopped before it removed", async () => {
  const { dataDir, root, reclaim } = await project();
  await rename(root, `${root}.reclaiming-${crypto.randomUUID()}`);

  await reclaim(0);

  expect(
    (await readdir(join(dataDir, "project-workspaces"))).filter(
      (name) => !name.endsWith(".lock"),
    ),
  ).toEqual([]);
});

test("an archive and a run that starts contend for one lock, which the archive leaves in place", async () => {
  const { root, lease, reclaim } = await project();
  await lease("first", 0);
  const lock = fs.statSync(`${root}.lock`).ino;

  const reclaiming = reclaim(5000);
  const starting = lease("second", 5000);
  await Bun.sleep(100);
  await releaseProjectWorkspace("first", false);

  // Whichever takes the lock first, the run holds a workspace that exists while it holds it.
  const next = await starting;
  expect({
    mode: next.mode,
    exists: fs.existsSync(next.workspace),
    lock: fs.statSync(`${root}.lock`).ino,
  }).toEqual({ mode: "writable", exists: true, lock });

  await releaseProjectWorkspace("second", false);
  await reclaiming;
  expect(fs.statSync(`${root}.lock`).ino).toBe(lock);
});
