import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzip } from "@corbits/zip";
import { SINGLE_USER } from "../auth/local-session.ts";
import { Router } from "../auth/router.ts";
import { openCore } from "../core/runtime.ts";
import { CodexKeys } from "../credentials/logins.ts";
import { PluginCredentials } from "../credentials/plugin-credentials.ts";
import { Vault } from "../credentials/vault.ts";
import * as dbModule from "../db/db.ts";
import { Store, type ProjectRecord } from "../db/store.ts";
import { Settings } from "../settings/settings.ts";
import { mountArtifactRoutes } from "./artifact-routes.ts";
import {
  editFolder,
  fileFolder,
  filedShots,
  readFiled,
  serveFiles,
} from "./files.ts";
import { Project, projectRoot, readExistingProjectData } from "./project.ts";
import type { RouteContext } from "./project-routes-helpers.ts";
import { mountTransfer } from "./transfer.ts";

const TENANT_ID = "ws-shots-test";
const PROJECT_PREFIX = "/api/tenants/:tenantId/projects/:projectId";
const tempDirs: string[] = [];

beforeAll(async () => {
  await dbModule.migrate();
});

afterAll(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function writeTree(root: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    const full = join(root, path);
    await mkdir(join(full, ".."), { recursive: true });
    await writeFile(full, text);
  }
}

async function makeFixture(projectId: string) {
  const dir = await mkdtemp(join(tmpdir(), "builder-shots-"));
  tempDirs.push(dir);
  const now = new Date().toISOString();
  const record: ProjectRecord = {
    projectId,
    tenantId: TENANT_ID,
    title: "Shots Test",
    status: "active",
    shippedAt: null,
    profile: null,
    createdAt: now,
    updatedAt: now,
  };
  const readSpy = spyOn(dbModule, "readDoc").mockResolvedValue(undefined);
  let settings: Settings;
  let store: Store;
  try {
    store = await Store.open();
    store.state.workspaces.push({
      id: TENANT_ID,
      name: "Shots",
      ownerId: SINGLE_USER.id,
      createdAt: now,
    });
    store.state.projects.push(record);
    store.save = async () => {};
    store.saveState = async (mutate) => {
      mutate(store.state);
    };
    const vault = await Vault.open(join(dir, "vault.key"));
    vault.save = async () => {};
    settings = new Settings(
      store,
      vault,
      new CodexKeys(vault),
      await PluginCredentials.open(vault, new URL("http://127.0.0.1:8100")),
    );
  } finally {
    readSpy.mockRestore();
  }
  const core = openCore({ dbPath: ":memory:" });
  const project = await Project.open(
    projectId,
    projectRoot(dir, projectId),
    core,
    { tenantId: TENANT_ID, workspaceId: TENANT_ID, principal: SINGLE_USER.id },
  );
  const router = new Router(store);
  const ctx: RouteContext = {
    guarded: (h) => h,
    changes: (h) => h,
    withRecord: (h) => (req, params, url) => h(record, req, url, params),
    withSession: () => () => {
      throw new Error("unused");
    },
    log: async () => [],
    runningAgents: async () => 0,
    conversationSnapshot: async () => ({
      record,
      log: project.history(),
      data: await readExistingProjectData(projectId, core),
      planSteps: [],
      asksApprovals: false,
      runningRuns: [],
    }),
  };
  mountArtifactRoutes(router, PROJECT_PREFIX, ctx);
  mountTransfer(router, store, settings, dir, core);
  return { dir, core, project, router };
}

describe("design .shots/ listing and exclusions", () => {
  test("artifact routes attach shots only for design folders and omit shots on legacy designs", async () => {
    const projectId = `proj-shots-routes-${crypto.randomUUID().slice(0, 8)}`;
    const { dir, core, project, router } = await makeFixture(projectId);
    const artifactIds: string[] = [];
    try {
      const optDir = join(dir, "opt");
      await writeTree(optDir, {
        "index.html": "<h1>Option</h1>",
        "DESIGN.md": "# Option\n",
        ".shots/home.png": "png-home",
        ".shots/items/detail.png": "png-detail",
      });
      const optFiles = await fileFolder(projectId, optDir);
      const opt = await project.file({
        kind: "design_option",
        title: "Modern",
        content: "# Option\n",
        files: optFiles,
      });

      const opt2Dir = join(dir, "opt2");
      await writeTree(opt2Dir, {
        "index.html": "<h1>Option2</h1>",
        ".shots/settings.png": "png-settings",
      });
      const opt2 = await project.file({
        kind: "design_option:alt",
        title: "Alt",
        content: "# Alt\n",
        files: await fileFolder(projectId, opt2Dir),
      });

      const legacyDir = join(dir, "legacy");
      await writeTree(legacyDir, {
        "index.html": "<h1>Legacy</h1>",
        "DESIGN.md": "# Legacy\n",
      });
      const legacy = await project.file({
        kind: "design",
        title: "Legacy",
        content: "# Legacy\n",
        files: await fileFolder(projectId, legacyDir),
      });

      const otherDir = join(dir, "other");
      await writeTree(otherDir, {
        "notes.txt": "hello",
        ".shots/ignored.png": "png-ignored",
      });
      const other = await project.file({
        kind: "file",
        title: "Notes",
        content: "",
        files: await fileFolder(projectId, otherDir),
      });
      artifactIds.push(
        opt.artifactId,
        opt2.artifactId,
        legacy.artifactId,
        other.artifactId,
      );

      const selectSpy = spyOn(dbModule.drizzleDb, "select");
      const listingQueries = () =>
        selectSpy.mock.calls.filter(
          ([fields]) => fields !== undefined && "files" in fields,
        ).length;
      try {
        const listRes = await router.fetch(
          new Request(
            `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/artifacts`,
          ),
        );
        expect(listRes.status).toBe(200);
        const listBody = (await listRes.json()) as {
          artifacts: { artifactId: string; files?: { shots?: string[] } }[];
        };
        // Batched into one folderVersions query across design folders only.
        expect(listingQueries()).toBe(1);
        const byId = new Map(
          listBody.artifacts.map((item) => [item.artifactId, item]),
        );
        expect(byId.get(opt.artifactId)?.files?.shots).toEqual([
          ".shots/home.png",
          ".shots/items/detail.png",
        ]);
        expect(byId.get(opt2.artifactId)?.files?.shots).toEqual([
          ".shots/settings.png",
        ]);
        expect(byId.get(legacy.artifactId)?.files?.shots).toBeUndefined();
        expect(byId.get(other.artifactId)?.files?.shots).toBeUndefined();

        selectSpy.mockClear();
        const readOpt = await router.fetch(
          new Request(
            `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/artifacts/${opt.artifactId}`,
          ),
        );
        expect(readOpt.status).toBe(200);
        const optBody = (await readOpt.json()) as {
          files?: { shots?: string[] };
        };
        expect(optBody.files?.shots).toEqual([
          ".shots/home.png",
          ".shots/items/detail.png",
        ]);
        expect(listingQueries()).toBe(1);

        selectSpy.mockClear();
        const readLegacy = await router.fetch(
          new Request(
            `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/artifacts/${legacy.artifactId}`,
          ),
        );
        expect(readLegacy.status).toBe(200);
        expect(
          ((await readLegacy.json()) as { files?: { shots?: string[] } }).files
            ?.shots,
        ).toBeUndefined();
        expect(listingQueries()).toBe(1);

        selectSpy.mockClear();
        const readOther = await router.fetch(
          new Request(
            `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/artifacts/${other.artifactId}`,
          ),
        );
        expect(readOther.status).toBe(200);
        expect(
          ((await readOther.json()) as { files?: { shots?: string[] } }).files
            ?.shots,
        ).toBeUndefined();
        // Non-design folder artifact never triggers a .shots/ listing query.
        expect(listingQueries()).toBe(0);
      } finally {
        selectSpy.mockRestore();
      }
    } finally {
      await core.close();
      await dbModule.deleteProjectData(
        projectId,
        artifactIds.map((id) => `artifact:${id}:1`),
      );
    }
  });

  test("Files ZIP, editFolder, and transfer archives exclude .shots/", async () => {
    const projectId = `proj-shots-excl-${crypto.randomUUID().slice(0, 8)}`;
    const { dir, core, project, router } = await makeFixture(projectId);
    const artifactIds: string[] = [];
    const server = await serveFiles(0);
    try {
      const designDir = join(dir, "design");
      await writeTree(designDir, {
        "index.html": "<h1>Design</h1>",
        "tokens.css": ":root{}",
        ".shots/home.png": "UNIQUE_SHOT_BYTES",
      });
      const shotSha = new Bun.CryptoHasher("sha256")
        .update("UNIQUE_SHOT_BYTES")
        .digest("hex");
      const filed = await fileFolder(projectId, designDir);
      const design = await project.file({
        kind: "design",
        title: "Design",
        content: "# Design\n",
        files: filed,
      });

      const pkgDir = join(dir, "pkg");
      await writeTree(pkgDir, {
        "manifest.json": JSON.stringify({
          audience: "Team",
          decisionNeeded: "Approve",
          tone: "brief",
          length: "short",
          sources: [
            {
              artifactId: design.artifactId,
              kind: "design",
              title: "Design",
              version: design.version,
              sha256: design.sha256,
            },
          ],
        }),
        "index.html": "<h1>Pkg</h1>",
        ".shots/stale.png": "pkg-shot",
      });
      const pkg = await project.file({
        kind: "approval_package",
        title: "Pkg",
        content: "",
        files: await fileFolder(projectId, pkgDir),
      });
      artifactIds.push(design.artifactId, pkg.artifactId);

      const blobsSpy = spyOn(dbModule, "getBlobs");
      try {
        const zipRes = await fetch(
          `${server.url.origin}/${encodeURIComponent(filed.id)}/${String(filed.version)}.zip`,
        );
        expect(zipRes.status).toBe(200);
        const zipPaths = (
          await unzip(new Uint8Array(await zipRes.arrayBuffer()))
        ).map((entry) => entry.path);
        expect(zipPaths.sort()).toEqual(["index.html", "tokens.css"]);
        // Filtered before reading blobs from storage.
        expect(blobsSpy.mock.calls.flatMap(([keys]) => keys)).not.toContain(
          `file:${shotSha}`,
        );
      } finally {
        blobsSpy.mockRestore();
      }

      const edited = await editFolder(projectId, filed, {
        "tokens.css": () => ":root{--ok:1}",
      });
      if (typeof edited === "string") throw new Error(edited);
      expect(await filedShots(edited)).toEqual({});
      expect(Object.keys(await readFiled(edited)).sort()).toEqual([
        "index.html",
        "tokens.css",
      ]);

      const exportRes = await router.fetch(
        new Request(
          `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/export/archive?sections=design`,
        ),
      );
      expect(exportRes.status).toBe(200);
      const exportPaths = (
        await unzip(new Uint8Array(await exportRes.arrayBuffer()))
      ).map((entry) => entry.path);
      expect(exportPaths.some((path) => path.includes(".shots/"))).toBe(false);

      const pkgRes = await router.fetch(
        new Request(
          `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/packages/1/zip`,
        ),
      );
      expect(pkgRes.status).toBe(200);
      const pkgPaths = (
        await unzip(new Uint8Array(await pkgRes.arrayBuffer()))
      ).map((entry) => entry.path);
      expect(pkgPaths.some((path) => path.includes(".shots/"))).toBe(false);
    } finally {
      await server.stop(true);
      await core.close();
      await dbModule.deleteProjectData(
        projectId,
        artifactIds.map((id) => `artifact:${id}:1`),
      );
    }
  });
});
