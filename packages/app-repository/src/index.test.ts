import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzip } from "@corbits/zip";
import { EXCLUDED, openAppRepository, type AppTree } from "./index.ts";

const author = { name: "Builder", email: "builder@example.test" };
const text = new TextEncoder();
const decode = (bytes: Uint8Array | undefined) =>
  bytes === undefined ? undefined : new TextDecoder().decode(bytes);
const tree = (files: Record<string, string>): AppTree =>
  new Map(
    Object.entries(files).map(([path, body]) => [path, text.encode(body)]),
  );
const asText = (files: AppTree) =>
  Object.fromEntries([...files].map(([path, bytes]) => [path, decode(bytes)]));

let root: string;
let directory: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "app-repository-"));
  directory = join(root, "project.git");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

test("the files a commit names executable read back executable, and a changed mode is a new version", async () => {
  const repository = await openAppRepository(directory);
  const files = tree({ "scripts/build.sh": "#!/bin/sh\n", "README.md": "x" });
  const executable = new Set(["scripts/build.sh"]);
  const first = await repository.commit(files, "First", author, {
    executable,
  });
  expect((await repository.read())?.executable).toEqual(executable);
  expect(
    await repository.commit(files, "Same", author, { executable }),
  ).toEqual({ version: first.version, changed: false });
  const plain = await repository.commit(files, "Plain", author);
  expect(plain.changed).toBe(true);
  expect((await repository.read())?.executable).toEqual(new Set());
});

test("a new repository has no version", async () => {
  const repository = await openAppRepository(directory);
  expect(await repository.head()).toBeUndefined();
  expect(await repository.read()).toBeUndefined();
  expect(await repository.readFile("index.html")).toBeUndefined();
  expect(repository.bundle()).rejects.toThrow("app_version_not_found");
});

test("a commit becomes the head and reads back byte for byte", async () => {
  const repository = await openAppRepository(directory);
  const binary = new Uint8Array([0, 255, 1, 254]);
  const files = new Map([
    ...tree({ "index.html": "<p>hi</p>", "src/app.ts": "export {};\n" }),
    ["assets/logo.bin", binary],
  ]);

  const { version, changed } = await repository.commit(files, "First", author);

  expect(changed).toBe(true);
  expect(await repository.head()).toBe(version);
  const read = await repository.read();
  expect(read?.version).toBe(version);
  expect([...(read?.files.keys() ?? [])].sort()).toEqual([
    "assets/logo.bin",
    "index.html",
    "src/app.ts",
  ]);
  expect(read?.files.get("assets/logo.bin")).toEqual(binary);
  expect(decode(await repository.readFile("src/app.ts"))).toBe("export {};\n");
});

test("committing the same tree again changes nothing", async () => {
  const repository = await openAppRepository(directory);
  const first = await repository.commit(
    tree({ "a.txt": "a", "b/c.txt": "c" }),
    "First",
    author,
  );
  const again = await repository.commit(
    tree({ "b/c.txt": "c", "a.txt": "a" }),
    "Again",
    author,
  );

  expect(again).toEqual({ version: first.version, changed: false });
  expect(await repository.head()).toBe(first.version);
});

test("an older version stays readable after a new commit", async () => {
  const repository = await openAppRepository(directory);
  const first = await repository.commit(
    tree({ "a.txt": "one" }),
    "First",
    author,
  );
  const second = await repository.commit(
    tree({ "a.txt": "two", "b.txt": "b" }),
    "Second",
    author,
  );

  expect(second.changed).toBe(true);
  expect(asText((await repository.read(first.version))!.files)).toEqual({
    "a.txt": "one",
  });
  expect(decode(await repository.readFile("a.txt", first.version))).toBe("one");
  expect(decode(await repository.readFile("a.txt"))).toBe("two");
  expect(await repository.readFile("b.txt", first.version)).toBeUndefined();
});

test("an unknown version, a directory or an unsafe path reads as absent", async () => {
  const repository = await openAppRepository(directory);
  await repository.commit(tree({ "src/app.ts": "x" }), "First", author);

  expect(await repository.read("0".repeat(40))).toBeUndefined();
  expect(await repository.read("main")).toBeUndefined();
  expect(await repository.readFile("src")).toBeUndefined();
  expect(await repository.readFile("../HEAD")).toBeUndefined();
  expect(await repository.readFile("missing.txt")).toBeUndefined();
});

test("excluded paths are never committed", async () => {
  const repository = await openAppRepository(directory);
  await repository.commit(
    tree({
      "index.html": "app",
      ".env": "SECRET=1",
      ".env.example": "SECRET=",
      "node_modules/pkg/index.js": "x",
      "dist/app.js": "x",
      ".builder/DESIGN.md": "x",
      ".inputs/brief.md": "x",
      "server/keys/id.pem": "x",
    }),
    "First",
    author,
  );

  expect(asText((await repository.read())!.files)).toEqual({
    "index.html": "app",
  });
});

test("a tree with an unsafe or conflicting path is refused", async () => {
  const repository = await openAppRepository(directory);
  expect(
    repository.commit(tree({ "../escape": "x" }), "Bad", author),
  ).rejects.toThrow("app_path_invalid");
  expect(
    repository.commit(tree({ "a//b": "x" }), "Bad", author),
  ).rejects.toThrow("app_path_invalid");
  expect(
    repository.commit(tree({ a: "x", "a/b": "y" }), "Bad", author),
  ).rejects.toThrow("app_path_conflict");
  expect(await repository.head()).toBeUndefined();
});

test("reopening a repository keeps its history", async () => {
  const first = await openAppRepository(directory);
  const { version } = await first.commit(
    tree({ "a.txt": "a" }),
    "First",
    author,
  );
  const reopened = await openAppRepository(directory);
  expect(await reopened.head()).toBe(version);
});

test("concurrent commits both land, one on top of the other", async () => {
  const one = await openAppRepository(directory);
  const two = await openAppRepository(directory);
  const [a, b] = await Promise.all([
    one.commit(tree({ "a.txt": "a" }), "A", author),
    two.commit(tree({ "b.txt": "b" }), "B", author),
  ]);

  expect(a.changed && b.changed).toBe(true);
  const head = await one.head();
  expect([a.version, b.version]).toContain(head!);
  const other = head === a.version ? b.version : a.version;
  expect(await one.read(other)).toBeDefined();
});

test("a bundle is a zip of the version's tree", async () => {
  const repository = await openAppRepository(directory);
  const first = await repository.commit(
    tree({ "index.html": "one", "src/a.ts": "a" }),
    "First",
    author,
  );
  await repository.commit(tree({ "index.html": "two" }), "Second", author);

  const entries = await unzip(
    new Uint8Array(await repository.bundle(first.version)),
  );
  expect(
    Object.fromEntries(entries.map(({ path, data }) => [path, decode(data)])),
  ).toEqual({ "index.html": "one", "src/a.ts": "a" });
  const latest = await unzip(new Uint8Array(await repository.bundle()));
  expect(latest.map(({ path }) => path)).toEqual(["index.html"]);
});

test("EXCLUDED names the paths that never enter the repository", () => {
  for (const path of [
    "node_modules/x/index.js",
    "web/node_modules/x.js",
    "dist/app.js",
    ".env",
    ".env.local",
    ".env.example",
    "api/.ENV",
    ".builder/designs/index.html",
    ".inputs/brief.md",
    ".scratch/shot.png",
    ".git/config",
    ".npmrc",
    "data/app.sqlite3",
    "tls/server.key",
  ])
    expect([path, EXCLUDED(path)]).toEqual([path, true]);
  for (const path of [
    "index.html",
    "src/distance.ts",
    "docs/env.md",
    "src/environment.ts",
    "package.json",
  ])
    expect([path, EXCLUDED(path)]).toEqual([path, false]);
});
