import { afterAll, expect, spyOn, test } from "bun:test";
import * as fsPromises from "node:fs/promises";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { INPUTS_DIRECTORY } from "../config/inputs.ts";
import { claimKeptWorkspace, keepWorkspace } from "./project-workspace.ts";

const roots: string[] = [];
afterAll(() =>
  Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))),
);

async function workspaceWith(root: string, files: Record<string, string>) {
  const workspace = await mkdtemp(join(root, "run-"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(workspace, path)), { recursive: true });
    await writeFile(join(workspace, path), content);
  }
  return workspace;
}

async function listFiles(directory: string) {
  const entries = await readdir(directory, { recursive: true });
  return entries.toSorted();
}

test("the next run claims the last run's files and installed packages, never the design, inputs or an older run's files", async () => {
  const root = await mkdtemp(join(tmpdir(), "sb-project-workspace-"));
  roots.push(root);
  const kept = join(root, "kept", "project");
  const first = await workspaceWith(root, {
    "package.json": "{}",
    "src/old.ts": "",
  });
  await keepWorkspace(first, kept);
  const second = await workspaceWith(root, {
    "package.json": "{}",
    "node_modules/left-pad/index.js": "",
    ".builder/DESIGN.md": "",
    [`${INPUTS_DIRECTORY}/brief.md`]: "",
  });
  await keepWorkspace(second, kept);

  const next = await workspaceWith(root, {});
  await claimKeptWorkspace(kept, next);

  expect(await listFiles(next)).toEqual([
    "node_modules",
    "node_modules/left-pad",
    "node_modules/left-pad/index.js",
    "package.json",
  ]);
  expect(await readdir(dirname(kept))).toEqual([]);
});

test("a failed swap restores the previous kept workspace and cleans up staged files", async () => {
  const root = await mkdtemp(join(tmpdir(), "sb-project-workspace-"));
  roots.push(root);
  const kept = join(root, "kept", "project");
  const first = await workspaceWith(root, {
    "package.json": "{}",
    "src/kept.ts": "export const kept = true;",
  });
  await keepWorkspace(first, kept);

  const second = await workspaceWith(root, {
    "package.json": "{}",
    "src/new.ts": "export const fresh = true;",
  });
  const realRename = fsPromises.rename;
  const renameSpy = spyOn(fsPromises, "rename").mockImplementation(
    async (from, to) => {
      if (String(from).startsWith(`${kept}.next-`) && String(to) === kept) {
        throw new Error("swap_failed");
      }
      return realRename(from, to);
    },
  );
  try {
    await expect(keepWorkspace(second, kept)).rejects.toThrow("swap_failed");
  } finally {
    renameSpy.mockRestore();
  }

  const next = await workspaceWith(root, {});
  await claimKeptWorkspace(kept, next);
  expect(await listFiles(next)).toEqual(["package.json", "src", "src/kept.ts"]);
  expect(await readdir(dirname(kept))).toEqual([]);
});
