import { afterAll, beforeAll, expect, test } from "bun:test";
import JSZip from "jszip";
import { sql } from "drizzle-orm";
import { CATALOG } from "@corbits-builder/hub/plugins/catalog";
import { APP_VERSION_HEADER } from "@corbits-builder/schemas/app-files";
import { toolContexts } from "@corbits-builder/hub/worker/tool-context";
import {
  startInProcessHub,
  type InProcessHub,
} from "./support/in-process-hub.ts";
import { runRecord, specialistRef } from "./support/runs.ts";

let hub: InProcessHub;
type Seeded = Awaited<ReturnType<InProcessHub["seedProject"]>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(() => hub?.close());

const PRODUCTION = {
  install: "bun install --frozen-lockfile",
  build: "bun run build",
  start: "bun run start",
  port: "PORT",
  data: ["server/data"],
};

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

// A project with a saved app and how it runs in production, and a run the coordinator started for
// one of server's actions there, publish unless said.
async function publishing(title: string, action = "publish") {
  const seeded = await hub.seedProject(title);
  const { projectId, person, path } = seeded;
  await hub.call("POST", `${path}/values`, {
    values: { "stack.production": PRODUCTION },
  });
  await hub.seedApp(path, { "package.json": "{}" });
  return {
    path,
    person,
    projectId,
    run: await actionRun(seeded, "server", action),
  };
}

// The code of the hub's refusal a run's call failed with.
const refusal = async (call: Promise<unknown>) => {
  try {
    await call;
  } catch (error) {
    const cause: unknown = error instanceof Error ? error.cause : undefined;
    if (typeof cause === "object" && cause !== null && "code" in cause)
      return cause.code;
    throw error;
  }
  throw new Error("The call was not refused");
};

test("a server publish run downloads its project's saved app and reads and records the values its action reads and writes, and no other", async () => {
  const { path, run } = await publishing("Published");

  const source = await run.source();
  expect(source?.version).toBe((await saved(path)).version ?? undefined);
  expect(source?.files.has("package.json")).toBe(true);
  expect(await run.values(["stack.production", "publish.release"])).toEqual({
    "stack.production": PRODUCTION,
    "publish.release": null,
  });
  const release = {
    target: "server",
    url: "http://203.0.113.7/",
    version: "v1",
    at: "2026-11-17T10:00:00.000Z",
  };
  await run.record({ "publish.release": release });
  expect(
    await hub.json(hub.call("GET", `${path}/values?keys=publish.release`)),
  ).toEqual({ values: { "publish.release": release } });

  // A value its action does not read, or one it does not write, is refused.
  expect(await refusal(run.values(["stack.run"]))).toBe("run_value_not_read");
  expect(await refusal(run.record({ "stack.run": {} }))).toBe(
    "run_value_not_written",
  );
}, 60_000);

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

test("a run whose action can write to a folder saves files into it in the saved app and gets the version the app's download names, and the same files again write nothing", async () => {
  const { path, person, run } = await publishing("Folder");
  const before = await saved(path);
  const folder = { "README.md": "# Publishing\n", settings: "A=1\n" };
  const written = await run.saveFolder(folder);
  if (!("version" in written)) throw new Error(written.refused);
  const { version } = written;
  expect(await saved(path)).toEqual({
    version,
    files: {
      ...before.files,
      "publish/server/README.md": "# Publishing\n",
      "publish/server/settings": "A=1\n",
    },
  });
  expect(await run.saveFolder(folder)).toEqual({ version });
  expect((await saved(path)).version).toBe(version);

  // A path that leaves the folder, or a coder at work, change nothing.
  const unchanged = await saved(path);
  await expect(run.saveFolder({ "../package.json": "x" })).rejects.toThrow();
  await hub.seedRun(person, "coder", true);
  expect(await run.saveFolder({ "README.md": "##\n" })).toEqual({
    refused: "app_being_written",
  });
  expect(await saved(path)).toEqual(unchanged);
}, 60_000);

test("a run whose action can write to no folder saves none", async () => {
  const { run } = await publishing("Removing", "remove");
  expect(await run.saveFolder({ "a.md": "#\n" })).toEqual({
    refused: "folder_not_writable",
  });
}, 60_000);
