import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { createBlobsSqlite } from "@corbits-experimental/core-adapter-blobs-sqlite";
import { BytesAbsent, putInto } from "@corbits-experimental/core-protocol";
import { unzip } from "@corbits/zip";
import { eq } from "drizzle-orm";
import { openCore } from "../core/runtime.ts";
import {
  deleteProjectData,
  drizzleDb,
  folderVersions,
  migrate,
  openSqliteDatabase,
} from "../db/db.ts";
import {
  fileFolder,
  readFiled,
  serveFiles,
  type FiledFolder,
} from "./files.ts";
import { Project } from "./project.ts";

const core = openCore({ dbPath: ":memory:" });
const PROJECT_ID = `proj-files-test-${crypto.randomUUID()}`;
const HOSTS = ["127.0.0.1", "localhost"];
const HAS_IPV6_LOOPBACK = Object.values(networkInterfaces())
  .flat()
  .some((address) => address?.address === "::1");
let tempDir: string | undefined;
let filed: FiledFolder;
let server: Awaited<ReturnType<typeof serveFiles>> | undefined;

if (HAS_IPV6_LOOPBACK) HOSTS.push("[::1]");

beforeAll(async () => {
  await migrate();
  await core.ensureProjectRun(PROJECT_ID, {
    tenantId: "ws-files-test",
    workspaceId: "ws-files-test",
    principal: undefined,
  });
  tempDir = await mkdtemp(join(tmpdir(), "files-test-"));
  await writeFile(join(tempDir, "index.html"), "<h1>hello</h1>");
  await mkdir(join(tempDir, ".shots"));
  await writeFile(join(tempDir, ".shots/home.png"), "shot");
  filed = await fileFolder(core, PROJECT_ID, tempDir);
  server = await serveFiles(core, 0);
});

afterAll(async () => {
  await server?.stop(true);
  await core.close();
  await deleteProjectData(PROJECT_ID);
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

test.each(HOSTS)("serves files with a CSP sandbox over %s", async (host) => {
  if (!server) throw new Error("Files server did not start");
  const url = `http://${host}:${String(server.port)}/${filed.id}/${String(filed.version)}/`;
  const response = await fetch(url);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-security-policy")).toContain("sandbox");
  expect(await response.text()).toBe("<h1>hello</h1>");
});

test("excludes shots from the Files ZIP", async () => {
  if (!server) throw new Error("Files server did not start");
  const zip = await fetch(
    `${server.url.origin}/${filed.id}/${String(filed.version)}.zip`,
  );
  expect(zip.status).toBe(200);
  const entries = await unzip(new Uint8Array(await zip.arrayBuffer()));
  expect(entries.map(({ path }) => path)).toEqual(["index.html"]);
});

test("renders image files inline and keeps links for zips in folder list pages without immutable cache", async () => {
  if (!server) throw new Error("Files server did not start");
  const folder = await mkdtemp(join(tmpdir(), "files-list-test-"));
  try {
    await writeFile(join(folder, "red square.png"), "png");
    await writeFile(join(folder, "bundle.zip"), "zip");
    const listed = await fileFolder(core, PROJECT_ID, folder);
    const response = await fetch(
      `${server.url.origin}/${listed.id}/${String(listed.version)}/`,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toContain(
      "allow-downloads",
    );
    expect(response.headers.get("cache-control")).toBeNull();
    const html = await response.text();
    expect(html).toContain(
      '<img src="red%20square.png" alt="red square.png" loading="lazy" style="max-width:100%">',
    );
    expect(html).toContain('<a href="bundle.zip">bundle.zip</a>');
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("keeps files in Core and reuses the blob of an unchanged file", async () => {
  const folder = await mkdtemp(join(tmpdir(), "files-versions-"));
  try {
    await writeFile(join(folder, "same.txt"), PROJECT_ID);
    await writeFile(join(folder, "page.txt"), "one");
    const v1 = await fileFolder(core, PROJECT_ID, folder);
    await writeFile(join(folder, "page.txt"), "two");
    const v2 = await fileFolder(core, PROJECT_ID, folder, v1.id);

    const rows = await drizzleDb
      .select({ files: folderVersions.files })
      .from(folderVersions)
      .where(eq(folderVersions.id, v1.id))
      .orderBy(folderVersions.version);
    const [first, second] = rows.map(
      ({ files }) => files as Record<string, { sha256: string; blob: string }>,
    );
    expect(second?.["same.txt"]).toEqual(first?.["same.txt"]);
    expect(second?.["page.txt"]?.blob).not.toBe(first?.["page.txt"]?.blob);
    const read = await readFiled(core, v2);
    expect(new TextDecoder().decode(read["same.txt"])).toBe(PROJECT_ID);
    expect(new TextDecoder().decode(read["page.txt"])).toBe("two");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("runtime.erase({ unnamed: true }) preserves filed folder blobs while deleting unnamed ones", async () => {
  const folder = await mkdtemp(join(tmpdir(), "files-gc-"));
  const gcProjectId = `proj-files-gc-${crypto.randomUUID()}`;
  const dbPath = join(folder, "core.db");
  const localCore = openCore({ dbPath });
  const sqlite = openSqliteDatabase(dbPath);
  const blobs = createBlobsSqlite({ database: sqlite });
  try {
    await writeFile(join(folder, "index.html"), "<h1>keep me</h1>");
    const project = await Project.open(gcProjectId, folder, localCore, {
      tenantId: "ws-files-test",
      workspaceId: "ws-files-test",
      principal: undefined,
    });
    const saved = await fileFolder(localCore, gcProjectId, folder);
    await project.file({
      kind: "design",
      title: "Design",
      content: "",
      files: saved,
    });
    const orphan = await putInto(blobs, project.coreRunId)(
      new TextEncoder().encode("orphan"),
      "application/octet-stream",
    );
    await localCore.runtime.operator.erase(project.coreRunId, {
      unnamed: true,
    });
    let missing = false;
    try {
      await localCore.runtime.bytes(project.coreRunId).open(orphan);
    } catch (error) {
      missing = error instanceof BytesAbsent;
    }
    expect(missing).toBe(true);
    const read = await readFiled(localCore, saved);
    expect(new TextDecoder().decode(read["index.html"])).toBe(
      "<h1>keep me</h1>",
    );
  } finally {
    await localCore.close();
    sqlite.close();
    await deleteProjectData(gcProjectId);
    await rm(folder, { recursive: true, force: true });
  }
});
