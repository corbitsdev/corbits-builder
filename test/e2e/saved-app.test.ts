import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import JSZip from "jszip";
import type {
  AcceptanceChecklist,
  AppSnapshotReceipt,
  ArtifactList,
  LiveApp,
} from "@corbits-builder/schemas/artifact";
import { APP_VERSION_HEADER } from "@corbits-builder/schemas/app-files";
import {
  startInProcessHub,
  type InProcessHub,
} from "./support/in-process-hub.ts";

let hub: InProcessHub;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(() => hub?.close());

const appFiles = (checklist: string) => ({
  "package.json": "{}",
  "ACCEPTANCE.md": checklist,
});

// A web app project, as a first build that names a starter declares it, whose coder run has ended.
async function seedProject() {
  const { projectId, person, path } = await hub.seedProject("Saved app");
  await hub.call("POST", `${path}/values`, {
    values: { "stack.run": { command: "bun run dev", port: "PORT" } },
  });
  const coder = await hub.seedRun(person, "coder");
  return {
    path,
    coder,
    // The next version of the project's app: filed by the coder's run, as its passing check files
    // one, by the person, as an import files one, or by the person's Save of the coder's workspace.
    async file(
      checklist: string,
      source: "check" | "snapshot" | "import" = "check",
    ) {
      if (source === "snapshot") {
        await writeWorkspace(coder.workspace, appFiles(checklist));
        await hub.call("POST", `${path}/app/snapshot`);
        return;
      }
      const { artifacts } = hub.features();
      await artifacts.write(
        source === "check"
          ? { kind: "run", id: coder.id, tenantId: person.tenantId }
          : { kind: "person", id: person.userId, tenantId: person.tenantId },
        projectId,
        {
          kind: "app",
          title: "App",
          content: JSON.stringify({ files: appFiles(checklist) }),
        },
      );
    },
    repository: () => hub.seedAppRepository(projectId),
    push: (checklist: string) => hub.pushApp(projectId, appFiles(checklist)),
  };
}

async function writeWorkspace(
  workspace: string | undefined,
  files: Record<string, string>,
) {
  if (workspace === undefined) throw new Error("The coder has no workspace");
  await mkdir(workspace, { recursive: true });
  for (const [path, content] of Object.entries(files))
    await writeFile(join(workspace, path), content);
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
}, 60_000);

test("a project with filed versions and no app repository reads its main-line version, never a person's Save", async () => {
  const project = await seedProject();
  await project.file("# Checked\n");
  await project.file("# Saved\n", "snapshot");

  expect(await readBack(project.path)).toEqual({
    download: "# Checked\n",
    checklist: "# Checked\n",
    live: "filed",
  });
}, 60_000);

test("a filed version stays the saved app while the app repository holds no app yet", async () => {
  const project = await seedProject();
  await project.file("# Checked\n");
  await project.repository();

  expect(await readBack(project.path)).toEqual({
    download: "# Checked\n",
    checklist: "# Checked\n",
    live: "filed",
  });
}, 60_000);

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
}, 60_000);

test("an export after a Save carries the version it filed in build/", async () => {
  const project = await seedProject();
  await project.push("# Pushed\n");
  await writeWorkspace(project.coder.workspace, appFiles("# Workspace\n"));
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
}, 60_000);

test("an imported app counts as built only once a coder's passing check files a version", async () => {
  const project = await seedProject();
  const built = async () =>
    (await hub.json<ArtifactList>(hub.call("GET", `${project.path}/artifacts`)))
      .appBuilt;
  await project.file("# Imported\n", "import");
  expect(await built()).toBe(false);
  await project.file("# Checked\n");
  expect(await built()).toBe(true);
}, 60_000);
