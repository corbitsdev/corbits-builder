import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppBundle } from "@corbits-builder/schemas/artifact";
import {
  runTargets,
  shownRun,
} from "@corbits-builder/schemas/installed-workflows";
import * as authModule from "../auth/auth.ts";
import { SINGLE_USER } from "../auth/local-session.ts";
import { Router } from "../auth/router.ts";
import type { Core } from "../core/runtime.ts";
import { Forwarder } from "../credentials/forward.ts";
import * as dbModule from "../db/db.ts";
import { migrate } from "../db/db.ts";
import { Store } from "../db/store.ts";
import type { Settings } from "../settings/settings.ts";
import { need } from "./shared.ts";
import { saveCommand } from "./session-files.ts";
import { openTestSession } from "./session-mbt-harness.ts";
import { mountTransfer } from "./transfer.ts";

let forwarder: Forwarder;
let dataDirectory: string;

beforeAll(async () => {
  await migrate();
  dataDirectory = await mkdtemp(join(tmpdir(), "builder-two-apps-"));
  forwarder = new Forwarder({
    resolve: async () => undefined,
    has: () => false,
    runKey: async () => "",
    bindRunKey: async () => ({ publicKey: "", state: "issued" }),
    forgetRunKey: async () => {},
  });
});

afterAll(async () => {
  forwarder.stop();
  await rm(dataDirectory, { recursive: true, force: true });
});

const WEB = { command: "bun run web", port: "PORT" };
const PHONE = {
  targets: {
    phone: { folder: "apps/phone", command: "bun run phone", port: "PORT" },
  },
  shown: "phone",
};

async function open(projectId: string, core?: Core) {
  const { session } = await openTestSession({
    projectId,
    dataDirectory,
    forwarder,
    ...(core ? { core } : {}),
  });
  const cwd = session.coordinatorWorkspace;
  await mkdir(cwd, { recursive: true });
  await mkdir(session.appFolder, { recursive: true });
  await symlink(session.appFolder, join(cwd, "app"));
  // Stands in for one coder run: what it writes in app/, then the coordinator's save of it.
  const build = async (files: Record<string, string>, run?: unknown) => {
    for (const [path, text] of Object.entries(files)) {
      const file = join(session.appFolder, path);
      await mkdir(join(file, ".."), { recursive: true });
      await writeFile(file, text);
    }
    const values = join(cwd, "values.json");
    await writeFile(values, JSON.stringify({ "stack.run": run }));
    return saveCommand(
      session,
      {
        operation: "save",
        path: join(cwd, "app"),
        ...(run === undefined ? {} : { values }),
      },
      cwd,
    );
  };
  const report = async (label: string) => {
    const apps = session.project.data.artifacts.filter(
      ({ kind }) => kind === "app",
    );
    const app = need(apps[0]);
    const versions: Record<string, unknown> = {};
    for (const { version } of app.versions) {
      const read = need(await session.project.content(app, version));
      const { files } = AppBundle.assert(JSON.parse(read.content));
      versions[`v${String(version)}`] = files;
    }
    const run = session.project.data.values["stack.run"] ?? null;
    const { targets, shown } = runTargets(run);
    const commands = Object.fromEntries(
      Object.keys(targets).map((name) => {
        const each = shownRun({ targets, shown: name });
        return [name, "command" in each ? each.command : each.summary];
      }),
    );
    console.log(
      `${label}: apps=${String(apps.length)} ${JSON.stringify(versions)} runs=${JSON.stringify(commands)} preview=${shown}`,
    );
    return { apps: apps.length, versions, commands, shown };
  };
  return { session, build, report };
}

test("1. a web app is built, then a phone app is added", async () => {
  const { session, build, report } = await open("proj-s1");
  try {
    await build({ "index.html": "WEB" }, WEB);
    await build({ "apps/phone/index.html": "PHONE" }, PHONE);
    const { apps, versions, commands } = await report("S1 add phone");
    expect(apps).toBe(1);
    expect(versions["v1"]).toEqual({ "index.html": "WEB" });
    expect(versions["v2"]).toEqual({
      "index.html": "WEB",
      "apps/phone/index.html": "PHONE",
    });
    expect(commands).toEqual({
      app: "bun run web",
      phone: "cd ./apps/phone && bun run phone",
    });
    // A later save that names no target is refused, so it cannot drop either run.
    const plain = await build({}, WEB);
    console.log("S1 unnamed run:", plain.content);
    expect(plain.isError).toBe(true);
    expect((await report("S1 after")).commands).toEqual(commands);
  } finally {
    await session.close();
  }
});

test("1b. a coder that writes over the web app's own files still can", async () => {
  const { session, build, report } = await open("proj-s1b");
  try {
    await build({ "index.html": "WEB" }, WEB);
    await build({ "index.html": "PHONE" }, WEB);
    const { versions } = await report("S1b overwrite at the root");
    expect(versions).toEqual({
      v1: { "index.html": "WEB" },
      v2: { "index.html": "PHONE" },
    });
  } finally {
    await session.close();
  }
});

test("2. an imported project with a web app gets a phone app", async () => {
  const first = await open("proj-s2-source");
  await first.build({ "index.html": "WEB" }, WEB);
  const { core } = first.session;
  const readSpy = spyOn(dbModule, "readDoc").mockResolvedValue(undefined);
  const store = await Store.open();
  readSpy.mockRestore();
  const now = new Date().toISOString();
  store.state.workspaces.push({
    id: "ws-two-apps",
    name: "Two apps",
    ownerId: SINGLE_USER.id,
    createdAt: now,
  });
  store.state.projects.push({
    projectId: "proj-s2-source",
    tenantId: "ws-two-apps",
    title: "Source",
    status: "active",
    shippedAt: null,
    profile: null,
    createdAt: now,
    updatedAt: now,
  });
  const router = new Router(store);
  mountTransfer(
    router,
    store,
    { profileFor: () => "test" } as unknown as Settings,
    dataDirectory,
    core,
  );
  router.post(
    "/api/tenants/:tenantId/projects/:projectId/mutations",
    async () => Response.json({}),
  );
  const allowed = spyOn(authModule, "mayChange").mockReturnValue(true);
  const base = "http://localhost:8100/api/tenants/ws-two-apps/projects";
  try {
    const exported = await router.fetch(
      new Request(`${base}/proj-s2-source/export`),
    );
    const response = await router.fetch(
      new Request(`${base}/import`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: await exported.text(),
      }),
    );
    const answer = (await response.json()) as { projectId: string };
    console.log("S2 import:", response.status);
    expect(response.ok).toBe(true);
    const { session, build, report } = await open(answer.projectId, core);
    try {
      console.log("S2 app folder:", (await readdir(session.appFolder)).join());
      const imported = await report("S2 imported");
      // An export carries documents and materials, not the project's values.
      expect(imported.commands).toEqual({});
      await build({ "apps/phone/index.html": "PHONE" }, PHONE);
      expect((await report("S2 add phone")).versions).toEqual({
        v1: { "index.html": "WEB" },
        v2: { "index.html": "WEB", "apps/phone/index.html": "PHONE" },
      });
      await build({}, { targets: { web: WEB } });
      expect((await report("S2 web run declared again")).commands).toEqual({
        phone: "cd ./apps/phone && bun run phone",
        web: "bun run web",
      });
    } finally {
      await session.close();
    }
  } finally {
    allowed.mockRestore();
    await first.session.close();
  }
});

test("3. a desktop app and a phone app from the start", async () => {
  const { session, build, report } = await open("proj-s3");
  try {
    const desktop = { ...WEB, folder: "apps/desktop" };
    await build(
      { "apps/desktop/main.ts": "DESKTOP" },
      { targets: { desktop } },
    );
    await build({ "apps/phone/index.html": "PHONE" }, PHONE);
    const { versions, commands } = await report("S3 both");
    expect(versions["v2"]).toEqual({
      "apps/desktop/main.ts": "DESKTOP",
      "apps/phone/index.html": "PHONE",
    });
    expect(Object.keys(commands)).toEqual(["desktop", "phone"]);
  } finally {
    await session.close();
  }
});

test("4. a desktop app survives both adding web and switching to web", async () => {
  const { session, build, report } = await open("proj-s4");
  try {
    const desktop = { ...WEB, folder: "apps/desktop" };
    const web = { ...WEB, folder: "apps/web" };
    await build(
      { "apps/desktop/main.ts": "DESKTOP" },
      { targets: { desktop } },
    );
    await build({ "apps/web/index.html": "WEB" }, { targets: { web } });
    expect((await report("S4 add web")).shown).toBe("desktop");
    await build({}, { targets: {}, shown: "web" });
    const { versions, shown } = await report("S4 switch to web");
    expect(shown).toBe("web");
    expect(versions["v2"]).toEqual({
      "apps/desktop/main.ts": "DESKTOP",
      "apps/web/index.html": "WEB",
    });
    await rm(join(session.appFolder, "apps/desktop"), { recursive: true });
    const lost = await build({ "apps/web/index.html": "WEB 2" });
    console.log("S4 desktop folder deleted:", lost.content);
    expect(lost.isError).toBe(true);
    expect((await report("S4 after refusal")).versions).toEqual(versions);
  } finally {
    await session.close();
  }
});
