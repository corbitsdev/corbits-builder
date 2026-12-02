import { afterAll, expect, test } from "bun:test";
import fs from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import git from "isomorphic-git";
import {
  leaseProjectWorkspace,
  projectWorkspace,
  projectWorkspaceRoot,
  readingProjectWorkspace,
  readWorkspaceRun,
  reclaimProjectWorkspace,
  releaseProjectWorkspace,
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
  await git.add({ fs, dir: workspace, gitdir, filepath: "app.ts" });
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
  return { dataDir, root, workspace, lease };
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
    first: [first.writable, first.workspace],
    respawned: [respawned.writable, respawned.workspace],
    runFolder: fs.lstatSync(run).isDirectory(),
    runFiles: await readdir(run),
  }).toEqual({
    first: [true, workspace],
    respawned: [true, workspace],
    runFolder: true,
    runFiles: ["left-by-a-tool.txt"],
  });
  await releaseProjectWorkspace(run, false);
});

test("a run that starts while another writes the project reads a copy of its last saved version, removed on release", async () => {
  const { root, workspace, lease } = await project();
  await lease("first", 0);
  await writeFile(join(workspace, "app.ts"), "unsaved");

  const reader = await lease("second", 0);

  expect({
    writable: reader.writable,
    read: await readFile(join(reader.workspace, "app.ts"), "utf8"),
  }).toEqual({ writable: false, read: "saved" });

  await releaseProjectWorkspace("second", false);
  await releaseProjectWorkspace("first", false);
  expect(await readdir(join(root, "readers"))).toEqual([]);
});

test("a run waits for the writer before it settles for a copy", async () => {
  const { workspace, lease } = await project();
  await lease("first", 0);
  const waiting = lease("second", 5000);
  await Bun.sleep(100);
  await releaseProjectWorkspace("first", false);

  const next = await waiting;
  expect([next.writable, next.workspace]).toEqual([true, workspace]);
  await releaseProjectWorkspace("second", false);
});

test("every run after one that was interrupted is told so until one of them returned the workspace to main", async () => {
  const { lease } = await project();

  const first = await lease("run", 0);
  await releaseProjectWorkspace("run", true);
  // A run that only read a design never opened the workspace, so it returned nothing to main.
  const neverOpened = await lease("run", 0);
  await releaseProjectWorkspace("run", false);
  const recovering = await lease("run", 0);
  recovering.markRecovered();
  await releaseProjectWorkspace("run", false);
  const afterRecovered = await lease("run", 0);
  await releaseProjectWorkspace("run", false);

  expect([
    first.interrupted,
    neverOpened.interrupted,
    recovering.interrupted,
    afterRecovered.interrupted,
  ]).toEqual([false, true, true, false]);
});

test("project ids that differ only in letter case get their own lowercase folders and locks", () => {
  const upper = projectWorkspaceRoot("/data", "Demo");
  const lower = projectWorkspaceRoot("/data", "demo");

  expect(upper.toLowerCase()).not.toBe(lower.toLowerCase());
  expect([upper, lower]).toEqual([upper.toLowerCase(), lower.toLowerCase()]);
  expect(projectWorkspace("/data", "Demo")).toBe(join(upper, "workspace"));
});

test("the run that writes the workspace is on record after its lease is released, and a run that reads a copy leaves the record alone", async () => {
  const { root, lease } = await project();
  expect(await readWorkspaceRun(root)).toBeUndefined();

  const writer = await lease("first", 0);
  await writer.recordRun("run-1");
  const reader = await lease("second", 0);
  await reader.recordRun("run-2");
  await releaseProjectWorkspace("second", false);
  await releaseProjectWorkspace("first", false);

  expect(await readWorkspaceRun(root)).toBe("run-1");
});

test("an archived project's workspace stays while the hub reads it", async () => {
  const { root, workspace } = await project();

  const read = await readingProjectWorkspace(root, async () => {
    await expect(reclaimProjectWorkspace(root, 0)).rejects.toThrow(
      /^project_workspace_busy:/,
    );
    return readFile(join(workspace, "app.ts"), "utf8");
  });

  expect(read).toBe("saved");
  await reclaimProjectWorkspace(root, 0);
  expect(fs.existsSync(root)).toBe(false);
});

test("an archived project's workspace is removed only once no run writes it", async () => {
  const { root, lease } = await project();
  await lease("first", 0);

  await expect(reclaimProjectWorkspace(root, 0)).rejects.toThrow(
    /^project_workspace_busy:/,
  );
  expect(fs.existsSync(join(root, "workspace", "app.ts"))).toBe(true);

  await releaseProjectWorkspace("first", false);
  await reclaimProjectWorkspace(root, 0);
  expect(fs.existsSync(root)).toBe(false);
});

test("an archived project's workspace stays while a run still reads its copy of it", async () => {
  const { root, lease } = await project();
  await lease("first", 0);
  const reader = await lease("second", 0);
  await releaseProjectWorkspace("first", false);

  await expect(reclaimProjectWorkspace(root, 0)).rejects.toThrow(
    /^project_workspace_busy:/,
  );
  expect(fs.existsSync(join(reader.workspace, "app.ts"))).toBe(true);

  await releaseProjectWorkspace("second", false);
  await reclaimProjectWorkspace(root, 0);
  expect(fs.existsSync(root)).toBe(false);
});

test("an archived project's workspace stays while it holds work the hub's repository lacks", async () => {
  const { root, workspace } = await project();
  await writeFile(join(workspace, "app.ts"), "unsaved");

  await expect(reclaimProjectWorkspace(root, 0)).rejects.toThrow(
    /^project_workspace_unsaved:/,
  );
  expect(await readFile(join(workspace, "app.ts"), "utf8")).toBe("unsaved");
});

test("an archive and a run that starts contend for one lock, which the archive leaves in place", async () => {
  const { root, lease } = await project();
  await lease("first", 0);
  const lock = fs.statSync(`${root}.lock`).ino;

  const reclaiming = reclaimProjectWorkspace(root, 5000);
  const starting = lease("second", 5000);
  await Bun.sleep(100);
  await releaseProjectWorkspace("first", false);

  // Whichever takes the lock first, the run holds a workspace that exists while it holds it.
  const next = await starting;
  expect({
    writable: next.writable,
    exists: fs.existsSync(next.workspace),
    lock: fs.statSync(`${root}.lock`).ino,
  }).toEqual({ writable: true, exists: true, lock });

  await releaseProjectWorkspace("second", false);
  await reclaiming;
  expect(fs.statSync(`${root}.lock`).ino).toBe(lock);
});
