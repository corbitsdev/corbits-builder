import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appFiles, readApp } from "@corbits-builder/isolation/preview-runner";
import { type Core, openCore } from "../core/runtime.ts";
import { packApp } from "./app-version.ts";
import { artifactReader, Project } from "./project.ts";

const VIDEO = crypto.getRandomValues(new Uint8Array(60_000));
const encoded = (text: string) => new TextEncoder().encode(text);
const app = { kind: "app", title: "App" };

let directory: string;
let core: Core;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "app-version-test-"));
  core = openCore({ dbPath: join(directory, "core.db") });
});

afterAll(async () => {
  await core.close();
  await rm(directory, { recursive: true, force: true });
});

const open = (id: string) =>
  Project.open(id, join(directory, id), core, {
    tenantId: "ws-app-version",
    workspaceId: "ws-app-version",
    principal: undefined,
  });

/** The bytes the project's run keeps. */
function kept(project: Project) {
  const db = new Database(join(directory, "core.db"), { readonly: true });
  try {
    return (
      db
        .query<{ blobs: number }, [string]>(
          "SELECT sum(length(bytes)) AS blobs FROM blobs WHERE run_id = ?",
        )
        .get(project.coreRunId)?.blobs ?? 0
    );
  } finally {
    db.close();
  }
}

async function saved(project: Project, version?: number) {
  const filed = project.artifact("app");
  const read =
    filed && (await artifactReader(core, project.id).app(filed, version));
  return read && new Map(read.files);
}

test("each version reads back byte for byte and keeps only what changed", async () => {
  const project = await open("edit");
  const first = new Map([
    ["video.mp4", VIDEO],
    ["copy.mp4", VIDEO],
    ["a b/ü.txt", encoded("\uFEFFhé\r\n")],
    ["empty.txt", encoded("")],
    ["__proto__", encoded("kept")],
    ["main.ts", encoded("one")],
  ]);
  await project.file({ ...app, content: first });
  const before = kept(project);
  expect(before).toBeLessThan(VIDEO.length * 2);

  const second = new Map(first).set("main.ts", encoded("two"));
  second.delete("empty.txt");
  second.delete("video.mp4");
  await project.file({ ...app, content: second });
  expect(kept(project) - before).toBeLessThan(2_000);

  // Only a deletion: nothing to pack. Then the first version's files again.
  const third = new Map(second);
  third.delete("main.ts");
  await project.file({ ...app, content: third });
  await project.file({ ...app, content: first });
  expect(await saved(project, 1)).toEqual(first);
  expect(await saved(project, 2)).toEqual(second);
  expect(await saved(project, 3)).toEqual(third);
  expect(await saved(project, 4)).toEqual(first);
});

test("an unchanged app adds no version, a new title only renames it", async () => {
  const project = await open("same");
  const files = new Map([["main.ts", encoded("one")]]);
  const { sha256 } = await project.file({ ...app, content: files });
  const before = kept(project);
  const again = await project.file({ ...app, content: files });
  const renamed = await project.file({ ...app, title: "New", content: files });
  expect([again.version, renamed.version]).toEqual([1, 1]);
  expect([again.sha256, renamed.sha256]).toEqual([sha256, sha256]);
  expect(project.artifact("app")).toMatchObject({ title: "New" });
  expect(kept(project)).toBe(before);
  expect(await saved(project)).toEqual(files);
});

test.each([
  ["binary and text", '{"files":{"main.ts":"one"},"binary":{"a.png":"/w=="}}'],
  ["a file named __proto__", '{"files":{"__proto__":"keep","a":"ok"}}'],
  ["text kept as binary", '{"files":{"z":"x"},"binary":{"a":"SGk="}}'],
  ["keys out of order", '{"files":{"b":"1","a":"2"}}'],
  ["one path as text and binary", '{"files":{"x":"t"},"binary":{"x":"/w=="}}'],
  ["half a surrogate pair", '{"files":{"a":"\\ud800"}}'],
])(
  "an app kept whole with %s reads as it was, and its folder saved again adds no version",
  async (name, content) => {
    const project = await open(`whole-${name}`);
    await project.file({ ...app, content });
    const filed = project.artifact("app")!;
    expect((await project.content(filed))?.content).toBe(content);

    const files = (await saved(project))!;
    const again = await project.file({ ...app, content: files });
    expect(again.version).toBe(1);

    const edited = new Map(files).set("new.ts", encoded("new"));
    await project.file({ ...app, content: edited });
    expect(await saved(project, 2)).toEqual(edited);
    expect((await project.content(filed, 1))?.content).toBe(content);
  },
);

test("a save without a text file is refused and leaves the last version as it was", async () => {
  const project = await open("fails");
  const files = new Map([["main.ts", encoded("one")]]);
  await project.file({ ...app, content: files });
  const failed = async (content: Map<string, typeof VIDEO>) => {
    try {
      await project.file({ ...app, content });
    } catch (error) {
      return String(error);
    }
    return "saved";
  };
  expect(await failed(new Map())).toContain("invalid_app");
  expect(await failed(new Map([["photo.png", VIDEO]]))).toContain(
    "invalid_app",
  );
  await project.file({ ...app, content: files });
  expect(project.artifact("app")?.versions).toHaveLength(1);
  expect(await saved(project)).toEqual(files);
});

test("a save fails when the last version cannot be read, rather than adding one", async () => {
  const project = await open("unreadable");
  const files = new Map([["main.ts", encoded("one")]]);
  await project.file({ ...app, content: files });
  const [version] = project.artifact("app")!.versions;
  const saving = packApp(files, version, () =>
    Promise.reject(new Error("database is locked")),
  );
  expect(saving).rejects.toThrow("database is locked");
});

test("a file read back does not keep the files it was packed with", async () => {
  const project = await open("replaced");
  const first = new Map([
    ["video.mp4", VIDEO],
    ["main.ts", encoded("one")],
  ]);
  await project.file({ ...app, content: first });
  const second = new Map(first).set("video.mp4", encoded("shorter"));
  await project.file({ ...app, content: second });
  const read = (await saved(project))!;
  expect(read).toEqual(second);
  expect(read.get("main.ts")!.buffer.byteLength).toBe(3);
});

test("an app of many files stays far under Core's event limit", async () => {
  const project = await open("many");
  const files = new Map(
    Array.from({ length: 5_000 }, (_, at) => [
      `src/a-rather-long-folder-name/${String(at)}.ts`,
      encoded(`export const v = ${String(at)};`),
    ]),
  );
  await project.file({ ...app, content: files });
  const version = project.artifact("app")?.versions.at(-1);
  expect(JSON.stringify(version).length).toBeLessThan(1_000);
  expect(await saved(project)).toEqual(files);
});

test("a folder's files are read as they are, without secrets or installs", async () => {
  const folder = join(directory, "folder");
  await mkdir(join(folder, "node_modules"), { recursive: true });
  await writeFile(join(folder, "node_modules", "x.js"), "x");
  await writeFile(join(folder, ".env"), "SECRET=1");
  await writeFile(join(folder, "video.mp4"), VIDEO);
  const read = readApp(folder, await appFiles(folder));
  expect([...read.keys()]).toEqual(["video.mp4"]);
  expect(new Uint8Array(read.get("video.mp4")!)).toEqual(VIDEO);
});
