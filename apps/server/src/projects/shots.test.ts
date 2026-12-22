import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ArtifactContent,
  ArtifactList,
} from "@corbits-builder/schemas/artifact";
import { unzip } from "@corbits/zip";
import { SINGLE_USER } from "../auth/local-session.ts";
import { Router } from "../auth/router.ts";
import { openCore } from "../core/runtime.ts";
import { ChatGptKeys } from "../credentials/logins.ts";
import { PluginCredentials } from "../credentials/plugin-credentials.ts";
import { Vault } from "../credentials/vault.ts";
import * as dbModule from "../db/db.ts";
import { Store, type ProjectRecord } from "../db/store.ts";
import { Settings } from "../settings/settings.ts";
import { mountArtifactRoutes } from "./artifact-routes.ts";
import { editFolder, fileFolder, readFiled } from "./files.ts";
import { Project, projectRoot, readExistingProjectData } from "./project.ts";
import type { RouteContext } from "./project-routes-helpers.ts";
import { mountTransfer } from "./transfer.ts";

const TENANT_ID = "ws-shots-test";
const PROJECT_PREFIX = "/api/tenants/:tenantId/projects/:projectId";
const tempDirs: string[] = [];

async function writeTree(root: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    const full = join(root, path);
    await mkdir(join(full, ".."), { recursive: true });
    await writeFile(full, text);
  }
}

async function makeFixture() {
  const projectId = `proj-shots-${crypto.randomUUID()}`;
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
      new ChatGptKeys(vault),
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
    core: () => core,
    projectRoot: (id) => projectRoot(dir, id),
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
      approvalGates: { design: false, build: false },
      runningRuns: [],
    }),
  };
  mountArtifactRoutes(router, PROJECT_PREFIX, ctx);
  mountTransfer(router, store, settings, dir, core);
  return {
    dir,
    core,
    project,
    request: (path: string) =>
      router.fetch(
        new Request(
          `http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}${path}`,
        ),
      ),
    close: async () => {
      await core.close();
      await dbModule.deleteProjectData(projectId);
    },
  };
}

async function zipPaths(response: Response) {
  expect(response.status).toBe(200);
  const entries = await unzip(new Uint8Array(await response.arrayBuffer()));
  return entries.map(({ path }) => path).sort();
}

beforeAll(dbModule.migrate);

afterAll(async () => {
  for (const dir of tempDirs) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("design screenshots", () => {
  test("lists the latest design shots and reads shots from the requested version", async () => {
    const { dir, core, project, request, close } = await makeFixture();
    try {
      const optionDir = join(dir, "option");
      await writeTree(optionDir, {
        "index.html": "<h1>Option</h1>",
        ".shots/home.png": "home",
      });
      const first = await fileFolder(core, project.id, optionDir);
      const option = {
        kind: "design_option",
        title: "Option",
        content: "# Option",
      };
      const { artifactId } = await project.file({ ...option, files: first });

      await rm(join(optionDir, ".shots/home.png"));
      await writeTree(optionDir, {
        ".shots/items/detail.png": "detail",
        ".shots/settings.png": "settings",
      });
      const latest = await fileFolder(core, project.id, optionDir, first.id);
      await project.file({ ...option, files: latest });

      const legacyDir = join(dir, "legacy");
      await writeTree(legacyDir, { "index.html": "<h1>Legacy</h1>" });
      const legacy = await project.file({
        kind: "design",
        title: "Legacy",
        content: "# Legacy",
        files: await fileFolder(core, project.id, legacyDir),
      });
      const other = await project.file({
        kind: "file",
        title: "Shared folder",
        content: "",
        files: latest,
      });

      const list = await request("/artifacts");
      expect(list.status).toBe(200);
      const { artifacts } = ArtifactList.assert(await list.json());
      const byId = new Map(artifacts.map((item) => [item.artifactId, item]));
      expect(byId.get(artifactId)).toMatchObject({
        version: 2,
        files: { shots: [".shots/items/detail.png", ".shots/settings.png"] },
      });
      for (const id of [legacy.artifactId, other.artifactId]) {
        const files = byId.get(id)?.files;
        expect(files).toBeDefined();
        expect(files?.shots).toBeUndefined();
      }

      const detail = await request(`/artifacts/${artifactId}?version=1`);
      expect(detail.status).toBe(200);
      expect(ArtifactContent.assert(await detail.json())).toMatchObject({
        version: 1,
        files: { shots: [".shots/home.png"] },
      });
    } finally {
      await close();
    }
  });

  test("a design says its form factors and each size's screenshots, and one filed without them says what it always did", async () => {
    const { dir, core, project, request, close } = await makeFixture();
    const WATCH = {
      is: "watch-app",
      sizes: [{ name: "watch", width: 198, height: 242 }],
    };
    const WEB = {
      is: "web-app",
      sizes: [
        { name: "desktop", width: 1280, height: 800 },
        { name: "phone", width: 390, height: 844 },
      ],
    };
    const fileDesign = async (title: string, files: Record<string, string>) => {
      const folder = join(dir, title);
      await writeTree(folder, { "index.html": "<h1>Design</h1>", ...files });
      const { artifactId } = await project.file({
        kind: "design_option",
        title,
        content: `# ${title}`,
        files: await fileFolder(core, project.id, folder),
      });
      return artifactId;
    };
    try {
      const png = ".shots/home.png";
      const filed = {
        watch: await fileDesign("watch", {
          "form-factor.json": JSON.stringify([WATCH]),
          [png]: "watch home",
        }),
        web: await fileDesign("web", {
          "form-factor.json": JSON.stringify([WEB]),
          [png]: "web home",
          ".shots/home@phone.png": "web home on a phone",
          ".shots/home/empty@phone.png": "a state on a phone",
        }),
        both: await fileDesign("both", {
          "form-factor.json": JSON.stringify([WEB, WATCH]),
          "index.html":
            '<section data-screen="home"></section><section data-screen="glance" data-form-factor="watch-app"></section>',
          [png]: "home",
          ".shots/glance.png": "glance",
        }),
        broken: await fileDesign("broken", {
          "form-factor.json": "[{",
          [png]: "home",
        }),
        legacy: await fileDesign("legacy", { [png]: "home" }),
      };
      const says = {
        watch: { shots: [png], formFactors: [WATCH] },
        web: {
          shots: [png, ".shots/home/empty@phone.png", ".shots/home@phone.png"],
          formFactors: [WEB],
        },
        both: {
          shots: [".shots/glance.png", png],
          formFactors: [WEB, WATCH],
          screens: { glance: "watch-app" },
        },
        broken: { shots: [png] },
        legacy: { shots: [png] },
      };

      const list = ArtifactList.assert(
        await (await request("/artifacts")).json(),
      );
      for (const name of [
        "watch",
        "web",
        "both",
        "broken",
        "legacy",
      ] as const) {
        const address = {
          url: expect.any(String),
          download: expect.any(String),
        };
        const item = list.artifacts.find(
          ({ artifactId }) => artifactId === filed[name],
        );
        expect(item?.files).toEqual({ ...address, ...says[name] });
        const detail = await request(`/artifacts/${filed[name]}?version=1`);
        expect(ArtifactContent.assert(await detail.json()).files).toEqual({
          ...address,
          ...says[name],
        });
      }
    } finally {
      await close();
    }
  });

  test("excludes shots from project exports, package ZIPs, and folder edits", async () => {
    const { dir, core, project, request, close } = await makeFixture();
    try {
      const designDir = join(dir, "design");
      await writeTree(designDir, {
        "index.html": "<h1>Design</h1>",
        "tokens.css": ":root{}",
        ".shots/home.png": "design shot",
      });
      const filed = await fileFolder(core, project.id, designDir);
      const design = await project.file({
        kind: "design",
        title: "Design",
        content: "# Design",
        files: filed,
      });
      const pkgDir = join(dir, "package");
      await writeTree(pkgDir, {
        "manifest.json": JSON.stringify({
          audience: "Team",
          decisionNeeded: "Approve",
          tone: "brief",
          length: "short",
          sources: [{ ...design, title: "Design" }],
        }),
        "index.html": "<h1>Package</h1>",
        ".shots/stale.png": "package shot",
      });
      await project.file({
        kind: "approval_package",
        title: "Package",
        content: "",
        files: await fileFolder(core, project.id, pkgDir),
      });

      const exported = await request("/export/archive?sections=design");
      expect(await zipPaths(exported)).toEqual([
        "design/index.html",
        "design/tokens.css",
        "project.json",
      ]);

      const pkg = await request("/packages/1/zip");
      const paths = await zipPaths(pkg);
      expect(paths).toContain("index.html");
      expect(paths.some((path) => path.includes(".shots/"))).toBe(false);

      const edited = await editFolder(core, project.id, filed, {
        "tokens.css": () => ":root{--ok:1}",
      });
      if (typeof edited === "string") throw new Error(edited);
      expect(Object.keys(await readFiled(core, edited)).sort()).toEqual([
        "index.html",
        "tokens.css",
      ]);
    } finally {
      await close();
    }
  });
});

describe("user manual pictures", () => {
  test("resolves filed user_manual pictures from the app folder and falls back to saved Core app bundles", async () => {
    const { project, request, close } = await makeFixture();
    try {
      const pngBytes = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRX0AAAAASUVORK5CYII=",
        "base64",
      );
      const livePngPath = join(
        project.root,
        "app",
        "docs",
        "manual",
        "01-home.png",
      );
      await mkdir(join(livePngPath, ".."), { recursive: true });
      await writeFile(livePngPath, pngBytes);

      const savedOnlyBytes = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      );
      await project.file({
        kind: "app",
        title: "App",
        content: JSON.stringify({
          files: { "docs/USER-MANUAL.md": "# Guide" },
          binary: {
            "docs/manual/02-saved.png": savedOnlyBytes.toString("base64"),
          },
        }),
      });

      const manual = await project.file({
        kind: "user_manual",
        title: "User manual",
        content:
          "# User manual\n\n![Home](manual/01-home.png)\n\n![Saved](manual/02-saved.png)\n",
      });

      const response = await request(`/artifacts/${manual.artifactId}`);
      expect(response.status).toBe(200);
      const parsed = ArtifactContent.assert(await response.json());
      expect(parsed.pictures?.["manual/01-home.png"]).toBe(
        `data:image/png;base64,${pngBytes.toString("base64")}`,
      );
      expect(parsed.pictures?.["manual/02-saved.png"]).toBe(
        `data:image/png;base64,${savedOnlyBytes.toString("base64")}`,
      );

      const plain = await project.file({
        kind: "user_manual",
        title: "User manual",
        content: "# User manual\n\nPlain text without pictures.\n",
      });
      const plainResponse = await request(
        `/artifacts/${plain.artifactId}?version=${String(plain.version)}`,
      );
      expect(plainResponse.status).toBe(200);
      const plainParsed = ArtifactContent.assert(await plainResponse.json());
      expect(plainParsed.pictures).toBeUndefined();
    } finally {
      await close();
    }
  });

  test("skips inline data URIs, oversized refs, traversal, and non-images beside real pictures", async () => {
    const { project, request, close } = await makeFixture();
    try {
      const docs = join(project.root, "app", "docs");
      await writeTree(docs, {
        "manual/01-home.png": "home",
        "manual/notes.txt": "notes",
        "secret.png": "secret",
      });
      const huge = "A".repeat(100 * 1024);
      const manual = await project.file({
        kind: "user_manual",
        title: "User manual",
        content: [
          "![Home](manual/01-home.png)",
          `![Inline](data:image/png;base64,${huge})`,
          `![Oversized](manual/${huge}.png)`,
          "![Escape](manual/../secret.png)",
          "![Notes](manual/notes.txt)",
        ].join("\n\n"),
      });

      const response = await request(`/artifacts/${manual.artifactId}`);
      expect(response.status).toBe(200);
      expect(ArtifactContent.assert(await response.json()).pictures).toEqual({
        "manual/01-home.png": `data:image/png;base64,${Buffer.from("home").toString("base64")}`,
      });
    } finally {
      await close();
    }
  });
});
