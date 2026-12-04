import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import JSZip from "jszip";
import { toolConsumer } from "@intx/authz";
import { createNoopCredentialCipher } from "@intx/crypto";
import { createRunTokenStore } from "@intx/db";
import { grant } from "@intx/db/schema";
import {
  createAgentRepoStore,
  createAssetService,
  DEFAULT_ASSET_REF,
  type RepoStore,
} from "@intx/hub-sessions";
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
}, 120_000);

afterAll(() => hub?.close());

const PRODUCTION = {
  install: "bun install --frozen-lockfile",
  build: "bun run build",
  start: "bun run start",
  port: "PORT",
  data: ["server/data"],
};

// A project with a saved app and how it runs in production, and a run the coordinator started for
// one of server's actions there, publish unless said, holding the project read its package's grant
// requirements give it.
async function publishing(title: string, action = "publish") {
  const { projectId, person, path } = await hub.seedProject(title);
  await hub.call("POST", `${path}/values`, {
    values: { "stack.production": PRODUCTION },
  });
  await hub.seedApp(path, { "package.json": "{}" });
  const run = await hub.seedRun(person, "server", true);
  await hub.call("POST", `${path}/run-actions`, {
    runId: run.id,
    plugin: "server",
    action,
  });
  await hub.db.insert(grant).values({
    id: randomUUID(),
    tenantId: person.tenantId,
    principalId: run.principalId,
    resource: `sb-project:${projectId}`,
    action: "read",
    effect: "allow",
    origin: "system",
  });
  const tokens = createRunTokenStore({
    db: hub.db,
    cipher: createNoopCredentialCipher(),
  });
  await tokens.mintIfAbsent(
    {
      principalId: run.principalId,
      consumers: [toolConsumer("@corbits-builder/server/tools")],
    },
    hub.db,
  );
  const [delivery] = await tokens.loadDelivery(run.principalId);
  return {
    path,
    person,
    projectId,
    token: { authorization: `Bearer ${delivery!.token}` },
  };
}

test("a server publish run downloads its project's saved app and reads the values its action reads, and nothing of another project", async () => {
  const { path, token } = await publishing("Published");
  const other = await publishing("Other");

  const archive = await hub.call(
    "GET",
    `${path}/app/archive`,
    undefined,
    token,
  );
  expect(archive.headers.get(APP_VERSION_HEADER)).toBe("v1");
  const zip = await JSZip.loadAsync(await archive.arrayBuffer());
  expect(
    Object.keys(zip.files).some((name) => name.endsWith("/package.json")),
  ).toBe(true);
  expect(
    await hub.json(
      hub.call(
        "GET",
        `${path}/run-values?keys=stack.production,publish.release`,
        undefined,
        token,
      ),
    ),
  ).toEqual({
    values: { "stack.production": PRODUCTION, "publish.release": null },
  });
  const release = {
    target: "server",
    url: "http://203.0.113.7/",
    version: "v1",
    at: "2026-11-17T10:00:00.000Z",
  };
  expect(
    await hub.json(
      hub.call(
        "POST",
        `${path}/run-values`,
        { values: { "publish.release": release } },
        token,
      ),
    ),
  ).toEqual({ values: { "publish.release": release } });

  // A value its action does not read, any value through the general route, and anything of
  // another project, are refused.
  await expect(
    hub.call("GET", `${path}/run-values?keys=stack.run`, undefined, token),
  ).rejects.toThrow("run_value_not_read");
  await expect(
    hub.call("GET", `${path}/values?keys=stack.production`, undefined, token),
  ).rejects.toThrow("HTTP 401");
  await expect(
    hub.call("GET", `${other.path}/app/archive`, undefined, token),
  ).rejects.toThrow("HTTP 401");
  await expect(
    hub.call(
      "GET",
      `${other.path}/run-values?keys=stack.production`,
      undefined,
      token,
    ),
  ).rejects.toThrow("HTTP 401");
  await expect(
    hub.call("POST", `${path}/app/archive`, {}, token),
  ).rejects.toThrow("HTTP 401");
});

// The saved app as its download holds it: its version and its files by their paths in the app.
async function saved(path: string) {
  const response = await hub.call("GET", `${path}/app/archive`);
  const zip = await JSZip.loadAsync(await response.arrayBuffer());
  const files: Record<string, string> = {};
  for (const file of Object.values(zip.files))
    if (!file.dir)
      files[file.name.slice(file.name.indexOf("/") + 1)] =
        await file.async("string");
  return { version: response.headers.get(APP_VERSION_HEADER), files };
}

test("a run whose action maintains a folder saves files into it in the saved app and gets the version the app's download names, and the same files again write nothing", async () => {
  const { path, person, projectId, token } = await publishing("Maintained");
  const saveFolder = (files: Record<string, string>) =>
    hub.json<{ version: string }>(
      hub.call("POST", `${path}/app/folder`, { files }, token),
    );
  // An app filed before app repositories has nowhere to save a folder.
  await expect(saveFolder({ "README.md": "#\n" })).rejects.toThrow(
    "app_not_filed",
  );

  await repoStore.writeTree(
    { kind: "hub" },
    {
      kind: "app",
      id: await ensureAppAsset(
        hub.db,
        createAssetService({ db: hub.db, repoStore }),
        person.tenantId,
        projectId,
        person.principalId,
      ),
    },
    DEFAULT_ASSET_REF,
    { files: { "package.json": "{}" }, message: "Edit" },
  );
  const before = await saved(path);
  const folder = { "README.md": "# Publishing\n", settings: "A=1\n" };
  const { version } = await saveFolder(folder);
  expect(await saved(path)).toEqual({
    version,
    files: {
      ...before.files,
      "publish/server/README.md": "# Publishing\n",
      "publish/server/settings": "A=1\n",
    },
  });
  expect(await saveFolder(folder)).toEqual({ version });
  expect((await saved(path)).version).toBe(version);

  // A path that leaves the folder, or a coder at work, change nothing.
  const unchanged = await saved(path);
  await expect(saveFolder({ "../package.json": "x" })).rejects.toThrow(
    "HTTP 400",
  );
  await hub.seedRun(person, "coder", true);
  await expect(saveFolder({ "README.md": "##\n" })).rejects.toThrow(
    "app_being_written",
  );
  expect(await saved(path)).toEqual(unchanged);
});

test("a run whose action maintains no folder saves none", async () => {
  const { path, token } = await publishing("Removing", "remove");
  await expect(
    hub.call("POST", `${path}/app/folder`, { files: { "a.md": "#\n" } }, token),
  ).rejects.toThrow("folder_not_maintained");
});
