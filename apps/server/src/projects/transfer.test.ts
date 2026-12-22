import { rejects } from "node:assert/strict";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import * as fsPromises from "node:fs/promises";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { unzip, zip, ZipError } from "@corbits/zip";
import * as authModule from "../auth/auth.ts";
import { SINGLE_USER } from "../auth/local-session.ts";
import { Router } from "../auth/router.ts";
import { openCore } from "../core/runtime.ts";
import { ChatGptKeys } from "../credentials/logins.ts";
import { PluginCredentials } from "../credentials/plugin-credentials.ts";
import { Vault } from "../credentials/vault.ts";
import * as dbModule from "../db/db.ts";
import { migrate } from "../db/db.ts";
import { Store, type ProjectRecord } from "../db/store.ts";
import { Settings } from "../settings/settings.ts";
import { fileFolder } from "./files.ts";
import { projectRoot } from "./app-folder.ts";
import { writeProjectMap } from "./project-map.ts";
import { Project } from "./project.ts";
import {
  safeMkdirInside,
  safeReadInside,
  safeRemoveInside,
  safeWriteInside,
} from "@corbits-builder/isolation/safe-files";
import { materialBytes } from "./shared.ts";
import { materialContent, mountTransfer } from "./transfer.ts";

const TENANT_ID = "ws-transfer-test";
const tempDirs: string[] = [];

beforeAll(async () => {
  await migrate();
});

afterAll(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function makeTransferFixture(
  projects: ProjectRecord[],
): Promise<{ store: Store; settings: Settings }> {
  const dir = await mkdtemp(join(tmpdir(), "builder-transfer-vault-"));
  tempDirs.push(dir);
  const readSpy = spyOn(dbModule, "readDoc").mockResolvedValue(undefined);
  try {
    const store = await Store.open();
    store.state.workspaces.push({
      id: TENANT_ID,
      name: "Transfer Test",
      ownerId: SINGLE_USER.id,
      createdAt: new Date().toISOString(),
    });
    store.state.projects.push(...projects);
    store.save = async () => {};
    store.saveState = async (mutate) => {
      mutate(store.state);
    };
    const vault = await Vault.open(join(dir, "vault.key"));
    vault.save = async () => {};
    const pluginCredentials = await PluginCredentials.open(
      vault,
      new URL("http://127.0.0.1:8100"),
    );
    const settings = new Settings(
      store,
      vault,
      new ChatGptKeys(vault),
      pluginCredentials,
    );
    return { store, settings };
  } finally {
    readSpy.mockRestore();
  }
}

async function expectRejects(
  promise: Promise<unknown>,
  check: (cause: unknown) => void,
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (cause) {
    caught = cause;
  }
  expect(caught).toBeDefined();
  check(caught);
}

function patchZipPath(
  archive: Uint8Array<ArrayBuffer>,
  from: string,
  to: string,
): Uint8Array<ArrayBuffer> {
  const src = new TextEncoder().encode(from);
  const dst = new TextEncoder().encode(to);
  if (src.length !== dst.length)
    throw new Error("Replacement path must match byte length.");
  const copy = new Uint8Array(archive);
  let matches = 0;
  for (let i = 0; i <= copy.length - src.length; i += 1) {
    let equal = true;
    for (let j = 0; j < src.length; j += 1) {
      if (copy[i + j] !== src[j]) {
        equal = false;
        break;
      }
    }
    if (equal) {
      copy.set(dst, i);
      matches += 1;
    }
  }
  if (matches < 2)
    throw new Error("Expected local header and central directory matches.");
  return copy;
}

describe("host symlink defense", () => {
  test("safeReadInside, safeWriteInside, and safeMkdirInside refuse symlinks escaping workspace", async () => {
    const base = await mkdtemp(join(tmpdir(), "builder-symlink-sec-"));
    try {
      const workspace = join(base, "workspace");
      const outside = join(base, "outside");
      await safeMkdirInside(workspace, ".");
      await safeMkdirInside(outside, ".");
      const outsideFile = join(outside, "secret.txt");
      await writeFile(outsideFile, "TOP_SECRET");
      await symlink(outsideFile, join(workspace, "escape-file"));
      await symlink(outside, join(workspace, "escape-dir"));

      expect(await safeReadInside(workspace, "escape-file")).toBeUndefined();
      expect(
        await safeReadInside(workspace, "escape-dir/secret.txt"),
      ).toBeUndefined();

      const isSymlinkErr = (cause: unknown) => {
        expect(cause).toBeInstanceOf(Error);
        expect((cause as Error).message).toMatch(/symbolic link/i);
      };
      await expectRejects(
        safeWriteInside(workspace, "escape-file", "OVERWRITTEN"),
        isSymlinkErr,
      );
      await expectRejects(
        safeWriteInside(workspace, "escape-dir/pwn.txt", "OVERWRITTEN"),
        isSymlinkErr,
      );
      await expectRejects(
        safeMkdirInside(workspace, "escape-dir/nested"),
        isSymlinkErr,
      );
      expect(await readFile(outsideFile, "utf8")).toBe("TOP_SECRET");

      await safeMkdirInside(workspace, "safe/dir");
      await safeWriteInside(workspace, "safe/dir/ok.txt", "hello");
      const content = await safeReadInside(workspace, "safe/dir/ok.txt");
      expect(content ? new TextDecoder().decode(content) : undefined).toBe(
        "hello",
      );
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  // Swaps the folder for a link at the moment the host opens the file, as a background command may.
  const swappedAtOpen = async (
    name: string,
    act: (workspace: string) => Promise<unknown>,
    check: (outside: string) => Promise<void>,
  ) => {
    const base = await mkdtemp(join(tmpdir(), "builder-swap-"));
    const workspace = join(base, "workspace");
    const outside = join(base, "outside");
    const { open } = fsPromises;
    const opened = spyOn(fsPromises, "open");
    try {
      await mkdir(join(workspace, ".builder"), { recursive: true });
      await writeFile(join(workspace, ".builder", name), "own");
      await mkdir(outside);
      await writeFile(join(outside, name), "TOP_SECRET");
      let swapped = false;
      opened.mockImplementation(async (...args) => {
        if (basename(String(args[0])) === name) {
          await rename(join(workspace, ".builder"), join(base, "moved"));
          await symlink(outside, join(workspace, ".builder"));
          swapped = true;
        }
        return open(...args);
      });
      await act(workspace);
      expect(swapped).toBe(true);
      await check(outside);
    } finally {
      opened.mockRestore();
      await rm(base, { recursive: true, force: true });
    }
  };

  test("a folder swapped for a link mid-write does not lead the write outside", () =>
    swappedAtOpen(
      "MAP.md",
      (workspace) => writeProjectMap(workspace, "# Project Map\n"),
      async (outside) => {
        expect(await readFile(join(outside, "MAP.md"), "utf8")).toBe(
          "TOP_SECRET",
        );
      },
    ));

  test("a folder swapped for a link mid-read does not lead the read outside", async () => {
    let read: Uint8Array | undefined;
    await swappedAtOpen(
      "notes.md",
      async (workspace) => {
        read = await safeReadInside(workspace, ".builder/notes.md");
      },
      async () => {
        expect(new TextDecoder().decode(read)).toBe("own");
      },
    );
  });

  test("nothing is removed through a linked folder", async () => {
    const base = await mkdtemp(join(tmpdir(), "builder-linked-"));
    try {
      const workspace = join(base, "workspace");
      const outside = join(base, "outside");
      await mkdir(workspace);
      await mkdir(join(outside, "saved"), { recursive: true });
      await symlink(outside, join(workspace, ".builder"));
      await safeRemoveInside(workspace, ".builder/saved", { recursive: true });
      expect(await readdir(outside)).toEqual(["saved"]);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});

test("a material's stored content gives back its own bytes", () => {
  for (const text of ["﻿A", "data:text/plain;base64,QQ==", ""]) {
    const bytes = Buffer.from(text);
    const content = materialContent(bytes, "text/plain");
    expect(Buffer.from(materialBytes(content))).toEqual(bytes);
  }
});

describe("ZIP export section filtering and ZIP bomb bounds", () => {
  test("a planning export carries documents and includes no app code", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-export-sec-"));
    const projectId = `sec-export-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const record: ProjectRecord = {
      projectId,
      tenantId: TENANT_ID,
      title: "Export Security Test",
      status: "active",
      shippedAt: null,
      profile: null,
      createdAt: now,
      updatedAt: now,
    };
    const core = openCore({ dbPath: ":memory:" });
    try {
      const project = await Project.open(
        projectId,
        projectRoot(dataDirectory, projectId),
        core,
        {
          tenantId: TENANT_ID,
          workspaceId: TENANT_ID,
          principal: SINGLE_USER.id,
        },
      );
      await project.file({
        kind: "product_requirements",
        title: "PRD",
        content: "# Public planning spec",
      });
      await project.file({
        kind: "app",
        title: "App",
        content: JSON.stringify({ files: { "src/app.ts": "APP_CODE_ONLY" } }),
      });

      const { store, settings } = await makeTransferFixture([record]);
      const router = new Router(store);
      mountTransfer(router, store, settings, dataDirectory, core);

      const jsonRes = await router.fetch(
        new Request(
          `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/export?sections=planning`,
        ),
      );
      expect(jsonRes.status).toBe(200);
      const exported = (await jsonRes.json()) as {
        documents: { kind: string; content: string }[];
      };
      expect(
        exported.documents.map(({ kind, content }) => [kind, content]),
      ).toEqual([["product_requirements", "# Public planning spec"]]);
      expect(JSON.stringify(exported)).not.toContain("APP_CODE_ONLY");

      const zipRes = await router.fetch(
        new Request(
          `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/export/archive?sections=planning`,
        ),
      );
      expect(zipRes.status).toBe(200);
      const paths = (
        await unzip(new Uint8Array(await zipRes.arrayBuffer()))
      ).map((entry) => entry.path);
      expect(paths).toContain("project.json");
      expect(paths).toContain("planning/product_requirements.md");
      expect(paths.some((path) => path.startsWith("build/"))).toBe(false);

      await project.record({
        type: "artifact.filed",
        artifactId: "a-missing",
        kind: "build_plan",
        title: "Missing Bytes Plan",
        version: { version: 1, sha256: "missing", filedAt: now },
      });
      await rejects(
        async () =>
          router.fetch(
            new Request(
              `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/export?sections=planning`,
            ),
          ),
        /build_plan a-missing has no stored content/,
      );
      await rejects(
        async () =>
          router.fetch(
            new Request(
              `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/export/archive?sections=planning`,
            ),
          ),
        /build_plan a-missing has no stored content/,
      );
    } finally {
      await core.close();
      await rm(dataDirectory, { recursive: true, force: true });
    }
  });

  test("planning export reads attached materials from Core blobs and fails when attachment bytes are missing", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-export-mat-"));
    const projectId = `mat-export-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const record: ProjectRecord = {
      projectId,
      tenantId: TENANT_ID,
      title: "Material Export Test",
      status: "active",
      shippedAt: null,
      profile: null,
      createdAt: now,
      updatedAt: now,
    };
    const core = openCore({ dbPath: ":memory:" });
    try {
      const project = await Project.open(
        projectId,
        projectRoot(dataDirectory, projectId),
        core,
        {
          tenantId: TENANT_ID,
          workspaceId: TENANT_ID,
          principal: SINGLE_USER.id,
        },
      );
      await project.attach(
        { title: "notes.txt", bytes: new TextEncoder().encode("Brand notes") },
        async () => {},
      );

      const { store, settings } = await makeTransferFixture([record]);
      const router = new Router(store);
      mountTransfer(router, store, settings, dataDirectory, core);

      const jsonRes = await router.fetch(
        new Request(
          `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/export?sections=planning`,
        ),
      );
      expect(jsonRes.status).toBe(200);
      const exported = (await jsonRes.json()) as {
        materials: { title: string; content: string }[];
      };
      expect(exported.materials).toEqual([
        { title: "notes.txt", content: "Brand notes" },
      ]);

      const zipRes = await router.fetch(
        new Request(
          `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/export/archive?sections=planning`,
        ),
      );
      expect(zipRes.status).toBe(200);
      const entries = await unzip(new Uint8Array(await zipRes.arrayBuffer()));
      const materialEntry = entries.find(
        (entry) => entry.path === "planning/materials/notes.txt",
      );
      expect(
        materialEntry
          ? new TextDecoder().decode(materialEntry.data)
          : undefined,
      ).toBe("Brand notes");

      await project.record({
        type: "artifact.filed",
        artifactId: "m-missing",
        kind: "material",
        title: "lost.png",
        version: { version: 1, sha256: "missing", filedAt: now },
      });
      await rejects(
        async () =>
          router.fetch(
            new Request(
              `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/export?sections=planning`,
            ),
          ),
        /material m-missing has no stored content/,
      );
      await rejects(
        async () =>
          router.fetch(
            new Request(
              `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/export/archive?sections=planning`,
            ),
          ),
        /material m-missing has no stored content/,
      );
    } finally {
      await core.close();
      await rm(dataDirectory, { recursive: true, force: true });
    }
  });

  test("legacy invalid v1 and valid v2 approval packages return independent 422 and 200 responses", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-pkg-zip-"));
    const projectId = `proj-pkg-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const record: ProjectRecord = {
      projectId,
      tenantId: TENANT_ID,
      title: "Approval Package Project",
      status: "active",
      shippedAt: null,
      profile: null,
      createdAt: now,
      updatedAt: now,
    };
    const core = openCore({ dbPath: ":memory:" });
    try {
      const { store, settings } = await makeTransferFixture([record]);
      const project = await Project.open(
        projectId,
        projectRoot(dataDirectory, projectId),
        core,
        {
          tenantId: TENANT_ID,
          workspaceId: TENANT_ID,
          principal: SINGLE_USER.id,
        },
      );
      const prd = await project.file({
        kind: "product_requirements",
        title: "PRD",
        content: "# PRD\nLaunch plan.",
      });

      // Seed legacy invalid v1 (missing manifest.json) directly via fileFolder + project.file.
      const v1Dir = join(dataDirectory, "v1-invalid");
      await mkdir(v1Dir, { recursive: true });
      await writeFile(join(v1Dir, "notes.md"), "# Legacy markdown only\n");
      const v1Files = await fileFolder(core, projectId, v1Dir);
      const v1 = await project.file({
        kind: "approval_package",
        title: "Deck",
        content: "",
        files: v1Files,
      });

      // Seed valid v2 referencing the filed PRD.
      const v2Dir = join(dataDirectory, "v2-valid");
      await mkdir(v2Dir, { recursive: true });
      await writeFile(
        join(v2Dir, "manifest.json"),
        JSON.stringify({
          audience: "Alice (CTO)",
          decisionNeeded: "Approve architecture",
          tone: "executive",
          length: "short",
          sources: [
            {
              artifactId: prd.artifactId,
              kind: "product_requirements",
              title: "PRD",
              version: prd.version,
              sha256: prd.sha256,
            },
          ],
        }),
      );
      await writeFile(join(v2Dir, "index.html"), "<h1>Slides</h1>");
      const v2Files = await fileFolder(core, projectId, v2Dir, v1Files.id);
      await project.file({
        artifactId: v1.artifactId,
        kind: "approval_package",
        title: "Deck",
        content: "",
        files: v2Files,
      });

      const router = new Router(store);
      mountTransfer(router, store, settings, dataDirectory, core);

      const v1Res = await router.fetch(
        new Request(
          `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/packages/1/zip`,
        ),
      );
      expect(v1Res.status).toBe(422);
      const v1Body = (await v1Res.json()) as {
        code?: string;
        retryable?: boolean;
      };
      expect(v1Body.code).toBe("invalid_approval_package");
      expect(v1Body.retryable).toBe(false);

      const v2Res = await router.fetch(
        new Request(
          `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/packages/2/zip`,
        ),
      );
      expect(v2Res.status).toBe(200);
      const paths = (
        await unzip(new Uint8Array(await v2Res.arrayBuffer()))
      ).map((entry) => entry.path);
      expect(paths).toContain("manifest.json");
      expect(paths).toContain("index.html");
      expect(paths).toContain("documents/product_requirements.md");
    } finally {
      await core.close();
      await rm(dataDirectory, { recursive: true, force: true });
    }
  });

  test("an export carries a document's own files, and importing it restores them", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-export-own-"));
    const core = openCore({ dbPath: ":memory:" });
    const record = (projectId: string): ProjectRecord => ({
      projectId,
      tenantId: TENANT_ID,
      title: "Deck",
      status: "active",
      shippedAt: null,
      profile: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const projectId = `own-files-${crypto.randomUUID()}`;
    const { store, settings } = await makeTransferFixture([record(projectId)]);
    const spies = [
      spyOn(settings, "profileFor").mockReturnValue("test"),
      spyOn(authModule, "requireWorkspaceChange").mockImplementation(() => {}),
    ];
    const router = new Router(store);
    mountTransfer(router, store, settings, dataDirectory, core);
    router.post(
      "/api/tenants/:tenantId/projects/:projectId/mutations",
      (_request, params) => {
        store.state.projects.push(record(params["projectId"] ?? ""));
        return Response.json({ ok: true });
      },
    );
    const base = `http://localhost:8100/api/tenants/${TENANT_ID}/projects`;
    const archive = async (path: string) => {
      const response = await router.fetch(new Request(`${base}/${path}`));
      expect(response.status).toBe(200);
      return new Map(
        (await unzip(new Uint8Array(await response.arrayBuffer()))).map(
          ({ path, data }) => [path, Buffer.from(data)],
        ),
      );
    };
    try {
      const project = await Project.open(
        projectId,
        projectRoot(dataDirectory, projectId),
        core,
        {
          tenantId: TENANT_ID,
          workspaceId: TENANT_ID,
          principal: SINGLE_USER.id,
        },
      );
      const fileOwn = async (
        entry: { kind: string; title: string; content: string },
        files: Record<string, string | Uint8Array>,
      ) => {
        const folder = await mkdtemp(join(dataDirectory, "own-"));
        for (const [path, data] of Object.entries(files))
          await safeWriteInside(folder, path, data);
        return project.file({
          ...entry,
          files: await fileFolder(core, projectId, folder),
        });
      };
      await project.file({
        kind: "problem_brief",
        title: "Brief",
        content: "# First",
      });
      const brief = await project.file({
        kind: "problem_brief",
        title: "Brief",
        content: "# Second",
      });
      const pdf = Buffer.from([0x25, 0x50, 0x44, 0x46, 0xff, 0x00]);
      await fileOwn(
        { kind: "approval_package", title: "Deck", content: "" },
        {
          "manifest.json": JSON.stringify({
            audience: "CEO",
            decisionNeeded: "Go",
            tone: "plain",
            length: "short",
            sources: [
              {
                artifactId: brief.artifactId,
                kind: "problem_brief",
                title: "Brief",
                version: brief.version,
                sha256: brief.sha256,
              },
            ],
          }),
          "index.html": "<h1>Slides</h1>",
          "deck.pdf": pdf,
        },
      );
      await fileOwn(
        { kind: "design", title: "Design", content: "# Design" },
        { "DESIGN.md": "# Design", "tokens.css": ":root{}" },
      );
      for (const name of ["one.csv", "two.csv"])
        await fileOwn(
          { kind: "file", title: name, content: "" },
          { [name]: name },
        );

      const exported = await archive(`${projectId}/export/archive`);
      expect([...exported.keys()].sort()).toEqual([
        "design/DESIGN.md",
        "design/tokens.css",
        "planning/approval_package/deck.pdf",
        "planning/approval_package/index.html",
        "planning/approval_package/manifest.json",
        "planning/file-2/two.csv",
        "planning/file/one.csv",
        "planning/problem_brief.md",
        "project.json",
      ]);

      const imported = await router.fetch(
        new Request(`${base}/import`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: exported.get("project.json")?.toString() ?? "",
        }),
      );
      expect(imported.status).toBe(200);
      const again = (await imported.json()) as { projectId: string };
      const restored = await archive(`${again.projectId}/export/archive`);
      // These name the project's own ids, which the import gives anew.
      for (const naming of [
        "project.json",
        "planning/approval_package/manifest.json",
      ]) {
        expect(restored.delete(naming)).toBe(true);
        exported.delete(naming);
      }
      expect(Object.fromEntries(restored)).toEqual(
        Object.fromEntries(exported),
      );
      const deck = await archive(`${again.projectId}/packages/1/zip`);
      expect(deck.get("documents/problem_brief.md")?.toString()).toBe(
        "# Second",
      );
      expect(deck.get("deck.pdf")).toEqual(pdf);
    } finally {
      for (const spy of spies) spy.mockRestore();
      await core.close();
      await rm(dataDirectory, { recursive: true, force: true });
    }
  });

  test("packages/zip rejects path traversal and oversized archives", async () => {
    const isZipError = (cause: unknown) => {
      expect(cause).toBeInstanceOf(ZipError);
    };
    await expectRejects(
      zip([{ path: "../escape.txt", data: "evil" }]),
      isZipError,
    );
    const traversal = patchZipPath(
      await zip([{ path: "aa/bb.txt", data: "payload" }]),
      "aa/bb.txt",
      "../bb.txt",
    );
    await expectRejects(unzip(traversal), isZipError);
    const bomb = await zip([{ path: "bomb.txt", data: "A".repeat(200_000) }]);
    expect(bomb.byteLength).toBeLessThan(2048);
    await expectRejects(unzip(bomb, { maxTotalBytes: 1024 }), isZipError);
  });
});
