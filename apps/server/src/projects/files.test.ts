import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as dbModule from "../db/db.ts";
import { fileFolder, serveFiles, type FiledFolder } from "./files.ts";

const PROJECT_ID = `proj-files-test-${crypto.randomUUID().slice(0, 8)}`;

let tempDir: string;
let filed: FiledFolder;
let server: Awaited<ReturnType<typeof serveFiles>>;

function supportsIpv6Loopback(): boolean {
  try {
    const probe = Bun.serve({
      hostname: "::1",
      port: 0,
      fetch: () => new Response(),
    });
    void probe.stop(true);
    return true;
  } catch {
    return false;
  }
}

beforeAll(async () => {
  await dbModule.migrate();
  tempDir = await mkdtemp(join(tmpdir(), "files-test-"));
  const folder = join(tempDir, "app");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "index.html"), "<h1>hello</h1>");
  filed = await fileFolder(PROJECT_ID, folder);
  server = await serveFiles(0);
});

afterAll(async () => {
  await server?.stop(true);
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

describe("files server dual-stack loopback", () => {
  test("serves over 127.0.0.1 with Content-Security-Policy: sandbox", async () => {
    const url = `http://127.0.0.1:${String(server.port)}/${encodeURIComponent(filed.id)}/${String(filed.version)}/`;
    const response = await fetch(url);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toContain(
      "sandbox",
    );
  });

  test("serves over localhost with Content-Security-Policy: sandbox", async () => {
    const url = `http://localhost:${String(server.port)}/${encodeURIComponent(filed.id)}/${String(filed.version)}/`;
    const response = await fetch(url);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toContain(
      "sandbox",
    );
  });

  test("serves over [::1] with Content-Security-Policy: sandbox", async () => {
    if (!supportsIpv6Loopback()) return;
    const url = `http://[::1]:${String(server.port)}/${encodeURIComponent(filed.id)}/${String(filed.version)}/`;
    const response = await fetch(url);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toContain(
      "sandbox",
    );
  });
});
