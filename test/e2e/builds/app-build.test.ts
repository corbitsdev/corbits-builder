import { afterAll, beforeAll, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { sql } from "drizzle-orm";
import { CATALOG } from "@corbits-builder/hub/plugins/catalog";
import { toolContexts } from "@corbits-builder/hub/worker/tool-context";
import { APP_VERSION_HEADER } from "@corbits-builder/schemas/app-files";
import {
  startInProcessHub,
  type InProcessHub,
} from "../support/in-process-hub.ts";
import { runRecord, specialistRef } from "../support/runs.ts";
import { toolReplay } from "../support/tool-replay.ts";

let hub: InProcessHub;
type Seeded = Awaited<ReturnType<InProcessHub["seedProject"]>>;

beforeAll(async () => {
  hub = await startInProcessHub(
    {},
    {
      toolReplay: toolReplay(
        join(import.meta.dir, "../../fixtures/tools/app-build"),
      ),
    },
  );
}, 120_000);

afterAll(() => hub?.close());

// A project whose saved app is these files, with values saying how it is built for production.
async function project(
  title: string,
  files: Record<string, string>,
  values: Record<string, unknown>,
) {
  const seeded = await hub.seedProject(title);
  if (Object.keys(values).length > 0)
    await hub.call("POST", `${seeded.path}/values`, { values });
  await hub.seedApp(seeded.path, files);
  return seeded;
}

const production = (install: string, build: string) => ({
  "stack.production": {
    install,
    build,
    start: "true",
    port: "PORT",
    data: [],
  },
});

const SOURCE = { "package.json": "{}", "src/page.txt": "page" };

type Built = Awaited<
  ReturnType<Awaited<ReturnType<typeof actionRun>>["build"]>
>;

// The paths of the files a build handed back, or the hub's refusal of it.
function builtPaths(built: Built) {
  if ("refused" in built) throw new Error(built.refused);
  return [...built.files.keys()].sort();
}

// A live run of the plugin's action in the project, admitted under the project's coordinator as
// execute admits one, and the hub as the run's tools reach it: its own project, and only what that
// action may do there. No worker takes the run, so it stays where Core put it.
async function actionRun(seeded: Seeded, plugin: string, action: string) {
  const listed = CATALOG.actions.find(
    (each) =>
      each.kind === "workflow" &&
      each.plugin === plugin &&
      each.action === action,
  );
  if (listed?.kind !== "workflow")
    throw new Error(`${plugin} ${action} is not installed`);
  const agent = listed.agent;
  const role = CATALOG.agents.get(agent)?.role;
  if (!role) throw new Error(`${agent} is not an installed agent`);
  const coordinator = await hub.services.coordinators.active(seeded.projectId);
  if (!coordinator) throw new Error(`${seeded.projectId} holds no coordinator`);
  const runId = `r-${crypto.randomUUID().replaceAll("-", "")}`;
  await hub.db.execute(
    sql`insert into run_action (run_id, project_id, parent_run_id, plugin, action, agent, role, slot) values (${runId}, ${seeded.projectId}, ${coordinator.runId}, ${plugin}, ${action}, ${agent}, ${role.name}, ${role.slot ?? role.name})`,
  );
  const actor = await hub.services.access.actorFor(
    seeded.person.userId,
    seeded.person.tenantId,
  );
  await hub.services.runs.start(actor, {
    ref: specialistRef(plugin, agent),
    labels: actor.scope,
    content: `Seeded ${plugin} ${action}`,
    runId,
  });
  const record = await runRecord(hub.services.runs, seeded.projectId, runId);
  const { worker } = hub.features();
  const contexts = toolContexts(worker, {
    role: role.name,
    declared: role,
    optional: [],
  });
  const context = contexts.contextOf({
    run: {
      runId,
      directorRef: record.directorRef,
      labels: record.labels,
      ...(record.principal === undefined
        ? {}
        : { principal: record.principal }),
    },
    call: { id: `call-${crypto.randomUUID()}`, name: "test" },
    signal: new AbortController().signal,
  });
  return context.hub;
}

test("a publishing run builds its project's saved app as it would for production, only the paths named", async () => {
  const own = await project(
    "Own",
    SOURCE,
    production("mkdir dist", "echo page > dist/index.html"),
  );
  const run = await actionRun(own, "server", "publish");
  const built = await run.build(["dist"]);
  // The build is of the saved app's version, the one its download names.
  const download = await hub.call("GET", `${own.path}/app/archive`);
  expect("version" in built && built.version).toBe(
    download.headers.get(APP_VERSION_HEADER) ?? "",
  );
  expect(builtPaths(built)).toEqual(["dist/index.html"]);
}, 120_000);

// The coder's web-app starter as a project's saved app, the way a first build files it.
async function starterFiles() {
  const root = join(import.meta.dir, "../../../plugins/coder/starter");
  const files: Record<string, string> = {};
  for (const entry of await readdir(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    const full = join(entry.parentPath, entry.name);
    if (
      !entry.isFile() ||
      /(^|\/)(node_modules|dist)\//.test(relative(root, full))
    )
      continue;
    files[relative(root, full)] = await readFile(full, "utf8");
  }
  return files;
}

test("the web-app starter installs and builds as it would for production, and hands back its built client", async () => {
  // What a first build that names the starter records of it.
  const webApp = CATALOG.appStarters.get("web-app");
  if (webApp === undefined)
    throw new Error("web-app is not an installed starter");
  const starter = await project("Starter", await starterFiles(), {
    "stack.starter": "web-app",
    "stack.production": webApp.production,
  });
  const run = await actionRun(starter, "server", "publish");
  const paths = builtPaths(await run.build(["client/dist"]));
  expect(paths).toContain("client/dist/index.html");
  expect(
    paths.some((name) => /^client\/dist\/assets\/.+\.js$/.test(name)),
  ).toBe(true);
  expect(paths.every((name) => name.startsWith("client/dist/"))).toBe(true);
}, 600_000);
