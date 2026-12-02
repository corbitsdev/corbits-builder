import { afterAll, beforeAll, expect, test } from "bun:test";
import JSZip from "jszip";
import { createArtifact, writeArtifactVersion } from "@corbits/artifacts";
import {
  createAgentRepoStore,
  createAssetService,
  DEFAULT_ASSET_REF,
  type RepoStore,
} from "@intx/hub-sessions";
import type {
  AcceptanceChecklist,
  AppSnapshotReceipt,
  AppVersionList,
  ArtifactList,
  LiveApp,
} from "@corbits-builder/schemas/artifact";
import { APP_VERSION_HEADER } from "@corbits-builder/schemas/app-files";
import { ensureAppAsset } from "@corbits-builder/hub/projects/app-repository";
import { loadHubSigningKey } from "@corbits-builder/hub/signing-key";
import { startInProcessHub } from "./support/in-process-hub.ts";

let hub: Awaited<ReturnType<typeof startInProcessHub>>;
let repoStore: RepoStore;

beforeAll(async () => {
  hub = await startInProcessHub();
  repoStore = createAgentRepoStore({
    dataDir: hub.dataDir,
    signingKey: await loadHubSigningKey(hub.dataDir),
  }).repoStore;
});

afterAll(() => hub?.close());

const appFiles = (checklist: string) => ({
  "package.json": "{}",
  "ACCEPTANCE.md": checklist,
});

// A project whose coder run has ended.
async function seedProject() {
  const { projectId, person, path } = await hub.seedProject("Saved app");
  const coder = await hub.seedRun(person, "coder");
  let app: string | undefined;
  // The project's app repository, created as the hub creates it for the coder's first push.
  const repository = () =>
    ensureAppAsset(
      hub.db,
      createAssetService({ db: hub.db, repoStore }),
      person.tenantId,
      projectId,
      person.principalId,
    );
  return {
    path,
    coder,
    // The app workspace on the local sidecar as the named coder run left it.
    writeWorkspace: (runId: string, checklist: string) =>
      hub.writeAppWorkspace(projectId, runId, appFiles(checklist)),
    // A run that still writes the app workspace, until the returned call ends it.
    holdWorkspace: (runId: string) => hub.holdAppWorkspace(projectId, runId),
    // The next version of the project's app, as the coder's sidecar files it once check-app
    // passes, or as a person's Save or import files it.
    async file(
      checklist: string,
      source: "check" | "snapshot" | "import" = "check",
    ) {
      const content = JSON.stringify({ files: appFiles(checklist) });
      const version = {
        scope: person,
        title: "App",
        content,
        metadata: {
          source,
          runId: coder.id,
          bytes: Buffer.byteLength(content),
        },
      };
      if (app)
        await writeArtifactVersion(hub.db, { ...version, artifactId: app });
      else
        app = (
          await hub.db.transaction((tx) =>
            createArtifact(tx, {
              ...version,
              ownerPrincipalId: person.principalId,
              kind: "app",
              source: { origin: "workflow" },
            }),
          )
        ).id;
    },
    repository,
    // A coder's push to the project's app repository's main.
    async push(checklist: string) {
      const assetId = await repository();
      await repoStore.writeTree(
        { kind: "hub" },
        { kind: "app", id: assetId },
        DEFAULT_ASSET_REF,
        { files: appFiles(checklist), message: "Edit" },
      );
    },
  };
}

// What the download, the acceptance route and the live app each read.
async function readBack(path: string) {
  const archive = await JSZip.loadAsync(
    await (await hub.call("GET", `${path}/app/archive`)).arrayBuffer(),
  );
  const live = await hub.json<LiveApp>(hub.call("GET", `${path}/app`));
  return {
    download: await archive.file("Saved-app/ACCEPTANCE.md")?.async("string"),
    checklist: (
      await hub.json<AcceptanceChecklist>(hub.call("GET", `${path}/acceptance`))
    ).markdown,
    live: live.source,
  };
}

test("a coder's push right after its check is what the download, the checklist and the live app read once its workspace is gone", async () => {
  const project = await seedProject();
  await project.file("# Checked\n");
  await project.push("# Pushed\n");

  expect(await readBack(project.path)).toEqual({
    download: "# Pushed\n",
    checklist: "# Pushed\n",
    live: "repository",
  });
});

test("a project with filed versions and no app repository reads its main-line version, never a person's Save", async () => {
  const project = await seedProject();
  await project.file("# Checked\n");
  await project.file("# Saved\n", "snapshot");

  expect(await readBack(project.path)).toEqual({
    download: "# Checked\n",
    checklist: "# Checked\n",
    live: "filed",
  });
});

test("a filed version stays the saved app while the app repository holds no app yet", async () => {
  const project = await seedProject();
  await project.file("# Checked\n");
  await project.repository();

  expect(await readBack(project.path)).toEqual({
    download: "# Checked\n",
    checklist: "# Checked\n",
    live: "filed",
  });
});

test("a download names the version it holds as a check reads the saved app", async () => {
  const version = async (path: string) =>
    (await hub.call("GET", `${path}/app/archive`)).headers.get(
      APP_VERSION_HEADER,
    );
  const filed = await seedProject();
  await filed.file("# Checked\n");
  await filed.file("# Saved\n", "snapshot");
  expect(await version(filed.path)).toBe("v1");

  const pushed = await seedProject();
  await pushed.push("# First\n");
  const first = await version(pushed.path);
  await pushed.push("# Second\n");
  const second = await version(pushed.path);
  expect(first).toMatch(/^[0-9a-f]{40}$/);
  expect(second).toMatch(/^[0-9a-f]{40}$/);
  expect(second).not.toBe(first);
});

test("a Save files the newest coder run's workspace once that run's own folder is gone, and an export after it carries that version in build/", async () => {
  const project = await seedProject();
  await project.push("# Pushed\n");
  await project.writeWorkspace(project.coder.id, "# Workspace\n");
  const { artifact } = await hub.json<AppSnapshotReceipt>(
    hub.call("POST", `${project.path}/app/snapshot`),
  );

  const archive = await JSZip.loadAsync(
    await (
      await hub.call(
        "GET",
        `${project.path}/export/archive?version=${String(artifact.version)}`,
      )
    ).arrayBuffer(),
  );
  expect(await archive.file("build/ACCEPTANCE.md")?.async("string")).toBe(
    "# Workspace\n",
  );
});

test("a Save while a run still writes the workspace files nothing of its unsaved files, and files them once the run let go", async () => {
  const project = await seedProject();
  await project.writeWorkspace(project.coder.id, "# Half-written\n");
  const save = () => hub.call("POST", `${project.path}/app/snapshot`);
  const letGo = await project.holdWorkspace("still-writing");

  // The project has no saved version yet, so the copy the hub reads instead holds no app.
  await expect(save()).rejects.toThrow(
    `HTTP 409: ${JSON.stringify({ code: "app_workspace_unavailable", runId: project.coder.id, reason: "workspace_empty" })}`,
  );
  await letGo();

  expect((await hub.json<AppSnapshotReceipt>(save())).filed).toBe(true);
});

test("a Save is refused while the newest coder run is on another sidecar, whatever an older run left on this one", async () => {
  const project = await seedProject();
  await project.writeWorkspace("an-older-run", "# Older run\n");

  const { snapshot } = await hub.json<AppVersionList>(
    hub.call("GET", `${project.path}/app/versions`),
  );

  expect(snapshot).toEqual({
    ready: false,
    code: "app_workspace_unavailable",
    runId: project.coder.id,
    reason: "not_on_local_sidecar",
  });
});

test("an imported app counts as built only once a coder's passing check files a version", async () => {
  const project = await seedProject();
  const built = async () =>
    (await hub.json<ArtifactList>(hub.call("GET", `${project.path}/artifacts`)))
      .appBuilt;
  await project.file("# Imported\n", "import");
  expect(await built()).toBe(false);
  await project.file("# Checked\n");
  expect(await built()).toBe(true);
});
