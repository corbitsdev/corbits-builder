import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAppRepository } from "@corbits-builder/app-repository";
import { appRepositoryPath } from "../projects/app-repository.ts";
import { createProjectWorkspaces } from "./project-workspace.ts";
import type { BuildPorts, WorkspacePolicy } from "./workspace-lifecycle.ts";

const roots: string[] = [];
afterAll(() =>
  Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))),
);

// Opening and closing a slot reaches no other part of the hub; a session that never opened its
// sandbox calls none of these.
const ports = new Proxy({} as BuildPorts, {
  get: (_, name) => () => {
    throw new Error(`port ${String(name)} called`);
  },
});

async function host() {
  const dataDir = await mkdtemp(join(tmpdir(), "builder-workspaces-"));
  roots.push(dataDir);
  const workspaces = createProjectWorkspaces({
    dataDir,
    ports,
    toolchains: { paths: [], dataDir },
    role: (name) =>
      name === "scratch" ? { workspace: "run" } : { workspace: "project" },
    // The coder works on the app; the designer on a design.
    policy: async (role) =>
      ({
        role,
        workspace: { kind: role === "coder" ? "app" : "design" },
      }) as WorkspacePolicy,
  });
  return { dataDir, workspaces };
}

const run = (runId: string, role = "coder", projectId = "project-1") => ({
  runId,
  projectId,
  role,
  slot: role,
});

async function exists(path: string) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

test("a run opens its slot's workspace and home, at the folder directoryOf names", async () => {
  const { workspaces } = await host();
  const opened = await workspaces.open(run("run-1"));
  expect(opened.directory).toBe(workspaces.directoryOf("project-1", "coder"));
  expect(await exists(opened.directory)).toBe(true);
  expect(await exists(opened.home)).toBe(true);
  expect(workspaces.session(opened.directory)?.run.runId).toBe("run-1");
});

test("a run that saved its work leaves the slot's files for the next run", async () => {
  const { workspaces } = await host();
  const { directory } = await workspaces.open(run("run-1"));
  await writeFile(join(directory, "index.ts"), "export {};");
  await workspaces.close(run("run-1"), { saved: true });
  expect(workspaces.session(directory)).toBeUndefined();

  await workspaces.open(run("run-2"));
  expect(await readdir(directory)).toEqual(["index.ts"]);
});

test("after a run that ends unsaved the next run starts from the saved app, keeping installed packages", async () => {
  const { workspaces } = await host();
  const { directory } = await workspaces.open(run("run-1"));
  await mkdir(join(directory, "node_modules", "left-pad"), { recursive: true });
  await writeFile(join(directory, "index.ts"), "half written");
  await workspaces.close(run("run-1"), { saved: false });

  await workspaces.open(run("run-2"));
  expect(await readdir(directory)).toEqual(["node_modules"]);
});

test("after a run no process closed the next run starts from the saved app", async () => {
  const { workspaces } = await host();
  const { directory } = await workspaces.open(run("run-1"));
  await writeFile(join(directory, "index.ts"), "half written");

  await workspaces.open(run("run-2"));
  expect(await readdir(directory)).toEqual([]);
});

test("after the app repository's main moved past the slot's files, the next run starts from main", async () => {
  const { dataDir, workspaces } = await host();
  const { directory } = await workspaces.open(run("run-1"));
  await mkdir(join(directory, "node_modules", "left-pad"), { recursive: true });
  await writeFile(join(directory, "index.ts"), "as the run left it");
  await workspaces.close(run("run-1"), { saved: true });
  // The hub saves a folder to main between runs, as a publish plugin does.
  const repository = await openAppRepository(
    appRepositoryPath(dataDir, "project-1"),
  );
  await repository.commit(
    new Map([["publish/server.ts", new TextEncoder().encode("serve")]]),
    "Publish",
    { name: "Builder", email: "builder@example.com" },
  );

  await workspaces.open(run("run-2"));
  expect(await readdir(directory)).toEqual(["node_modules"]);
});

test("a design slot keeps the draft a run left unsaved, for the next run of its concept", async () => {
  const { workspaces } = await host();
  const { directory } = await workspaces.open(run("run-1", "designer"));
  await writeFile(join(directory, "draft.md"), "half drawn");
  await workspaces.close(run("run-1", "designer"), { saved: false });

  await workspaces.open(run("run-2", "designer"));
  expect(await readdir(directory)).toEqual(["draft.md"]);
});

test("a run opening its slot again keeps what it already wrote, even after it closed unsaved", async () => {
  const { workspaces } = await host();
  const { directory } = await workspaces.open(run("run-1"));
  await writeFile(join(directory, "index.ts"), "mine");
  await workspaces.close(run("run-1"), { saved: false });

  await workspaces.open(run("run-1"));
  expect(await readdir(directory)).toEqual(["index.ts"]);
});

test("a role whose runs each get a fresh workspace finds its slot empty", async () => {
  const { workspaces } = await host();
  const { directory } = await workspaces.open(run("run-1", "scratch"));
  await writeFile(join(directory, "notes.md"), "draft");
  await workspaces.close(run("run-1", "scratch"), { saved: true });

  await workspaces.open(run("run-2", "scratch"));
  expect(await readdir(directory)).toEqual([]);
});

test("removing a project's workspaces leaves those of a project whose id it begins", async () => {
  const { workspaces } = await host();
  await workspaces.open(run("run-1", "coder", "shop"));
  const kept = await workspaces.open(run("run-2", "coder", "shop-v2"));

  await workspaces.remove("shop");
  expect(workspaces.session(kept.directory)?.run.runId).toBe("run-2");
});

test("removing a project's workspaces keeps its saved app", async () => {
  const { dataDir, workspaces } = await host();
  const { directory } = await workspaces.open(run("run-1"));
  const repository = appRepositoryPath(dataDir, "project-1");
  await mkdir(repository, { recursive: true });

  await workspaces.remove("project-1");
  expect(await exists(directory)).toBe(false);
  expect(await exists(repository)).toBe(true);
  expect(workspaces.session(directory)).toBeUndefined();
});
