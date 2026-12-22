import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppBundle } from "@corbits-builder/schemas/artifact";
import {
  AppRun,
  runTargets,
  shownRun,
} from "@corbits-builder/schemas/installed-workflows";
import { Forwarder } from "../credentials/forward.ts";
import { migrate } from "../db/db.ts";
import { need } from "./shared.ts";
import { saveCommand } from "./session-files.ts";
import { openTestSession } from "./session-mbt-harness.ts";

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

async function open(projectId: string) {
  const { session } = await openTestSession({
    projectId,
    dataDirectory,
    forwarder,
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
  const report = async () => {
    const [app, ...others] = session.project.data.artifacts;
    expect(others).toEqual([]);
    const read = need(await session.project.content(need(app)));
    const { targets, shown } = runTargets(
      session.project.data.values["stack.run"],
    );
    return {
      files: AppBundle.assert(JSON.parse(read.content)).files,
      commands: Object.fromEntries(
        Object.keys(targets).map((name) => [
          name,
          AppRun.assert(shownRun({ targets, shown: name })).command,
        ]),
      ),
      shown,
    };
  };
  return { session, build, report };
}

test("a web app is built, then a phone app is added", async () => {
  const { session, build, report } = await open("proj-s1");
  try {
    await build({ "index.html": "WEB" }, WEB);
    await build({ "apps/phone/index.html": "PHONE" }, PHONE);
    const both = await report();
    expect(both).toEqual({
      files: { "index.html": "WEB", "apps/phone/index.html": "PHONE" },
      commands: {
        app: "bun run web",
        phone: "cd ./apps/phone && bun run phone",
      },
      shown: "phone",
    });
    // A later save that names no target is refused, so it cannot drop either run.
    expect((await build({}, WEB)).isError).toBe(true);
    expect(await report()).toEqual(both);
  } finally {
    await session.close();
  }
});

test("a desktop app survives both adding web and switching to web", async () => {
  const { session, build, report } = await open("proj-s4");
  try {
    const desktop = { ...WEB, folder: "apps/desktop" };
    const web = { ...WEB, folder: "apps/web" };
    await build(
      { "apps/desktop/main.ts": "DESKTOP" },
      { targets: { desktop } },
    );
    await build({ "apps/web/index.html": "WEB" }, { targets: { web } });
    expect((await report()).shown).toBe("desktop");
    await build({}, { targets: {}, shown: "web" });
    const switched = await report();
    expect(switched.shown).toBe("web");
    expect(switched.files).toEqual({
      "apps/desktop/main.ts": "DESKTOP",
      "apps/web/index.html": "WEB",
    });
    await rm(join(session.appFolder, "apps/desktop"), { recursive: true });
    expect((await build({ "apps/web/index.html": "WEB 2" })).isError).toBe(
      true,
    );
    expect(await report()).toEqual(switched);
  } finally {
    await session.close();
  }
});
