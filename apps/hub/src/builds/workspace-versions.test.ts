import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  openAppRepository,
  type AppRepository,
} from "@corbits-builder/app-repository";
import { createWorkspaceVersions, EDIT } from "./workspace-versions.ts";

const roots: string[] = [];
afterAll(() =>
  Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))),
);

const author = { name: "Builder", email: "builder@example.invalid" };
const live = () => new AbortController().signal;

async function workspace(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), "builder-versions-"));
  roots.push(root);
  const directory = join(root, "workspace");
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(directory, path, ".."), { recursive: true });
    await writeFile(join(directory, path), content);
  }
  await mkdir(directory, { recursive: true });
  return { root, directory };
}

const text = (bytes: Uint8Array | undefined) =>
  bytes === undefined ? undefined : new TextDecoder().decode(bytes);

test("a scheduled version commits the workspace's app to the repository's main", async () => {
  const { root, directory } = await workspace({
    "package.json": "{}",
    "src/index.ts": "export {};",
  });
  const repository = await openAppRepository(join(root, "app.git"));
  const versions = createWorkspaceVersions({
    workspace: directory,
    repository: async () => repository,
    author,
  });

  versions.schedule(EDIT);
  await versions.idle();

  const main = await repository.read();
  expect([...(main?.files.keys() ?? [])].sort()).toEqual([
    "package.json",
    "src/index.ts",
  ]);
  expect(versions.status()).toEqual({
    state: "current",
    commit: main!.version,
  });
  expect(versions.saved()).toBe(true);
});

test("ignored files, installed packages and secrets never reach the repository", async () => {
  const { root, directory } = await workspace({
    "package.json": "{}",
    ".gitignore": "coverage/\n",
    "coverage/report.txt": "ran",
    "node_modules/left-pad/index.js": "module.exports = 1;",
    ".env": "TOKEN=x",
  });
  const repository = await openAppRepository(join(root, "app.git"));
  const versions = createWorkspaceVersions({
    workspace: directory,
    repository: async () => repository,
    author,
  });

  versions.schedule(EDIT);
  await versions.idle();

  expect([...((await repository.read())?.files.keys() ?? [])].sort()).toEqual([
    ".gitignore",
    "package.json",
  ]);
});

test("a change after the last version leaves the workspace unsaved until it is versioned", async () => {
  const { root, directory } = await workspace({ "package.json": "{}" });
  const repository = await openAppRepository(join(root, "app.git"));
  const versions = createWorkspaceVersions({
    workspace: directory,
    repository: async () => repository,
    author,
  });
  versions.schedule(EDIT);
  await versions.idle();

  await writeFile(join(directory, "index.ts"), "export {};");
  versions.schedule(EDIT);
  await versions.idle();

  expect(text(await repository.readFile("index.ts"))).toBe("export {};");
  expect(versions.saved()).toBe(true);
});

test("a check's failed version is told by versionChecked, and the next tool result hears of no other", async () => {
  const { directory } = await workspace({ "package.json": "{}" });
  const refusing = {
    head: async () => undefined,
    read: async () => undefined,
    readFile: async () => undefined,
    bundle: async () => new Uint8Array(),
    commit: async () => {
      throw new Error("disk full");
    },
  } satisfies AppRepository;
  const versions = createWorkspaceVersions({
    workspace: directory,
    repository: async () => refusing,
    author,
  });

  const checked = await versions.versionChecked(live());
  expect(checked?.failure).toContain("disk full");
  expect(versions.unheard()).toBeUndefined();
  expect(versions.saved()).toBe(false);
  expect(versions.status().state).toBe("failed");
});

test("a background version's failure is told once, with the next tool result", async () => {
  const { directory } = await workspace({ "package.json": "{}" });
  const versions = createWorkspaceVersions({
    workspace: directory,
    repository: async () => {
      throw new Error("repository missing");
    },
    author,
  });

  versions.schedule(EDIT);
  await versions.idle();

  expect(versions.unheard()).toContain("repository missing");
  expect(versions.unheard()).toBeUndefined();
});

test("once closing, a check's version is refused", async () => {
  const { root, directory } = await workspace({ "package.json": "{}" });
  const repository = await openAppRepository(join(root, "app.git"));
  const versions = createWorkspaceVersions({
    workspace: directory,
    repository: async () => repository,
    author,
  });

  await versions.close(live());

  expect(await versions.versionChecked(live())).toEqual({
    failure: "app_repository_closing: this run's app repository is closing",
    stopped: true,
  });
});
