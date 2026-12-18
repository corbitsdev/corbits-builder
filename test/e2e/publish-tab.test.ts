import { afterAll, beforeAll, expect, test } from "bun:test";
import { cp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PlanWrite, type PlanView } from "@corbits-builder/schemas/plan";
import { COORDINATOR_REF } from "./support/runs.ts";

// The hub reads its plugins once, from the repository's plugins folder, when it loads. A place to
// publish to is copied there: the hoster fixture and its plan, listed in the publish group, and
// resolving their imports through the hub's own dependencies.
const ROOT = join(import.meta.dir, "../..");
const PLACES = ["hoster", "hoster-publish"];
for (const folder of PLACES) {
  const installed = join(ROOT, "plugins", folder);
  await rm(installed, { recursive: true, force: true });
  await cp(join(ROOT, "apps/hub/src/plugins/fixtures", folder), installed, {
    recursive: true,
  });
  await symlink(
    join(ROOT, "apps/hub/node_modules"),
    join(installed, "node_modules"),
  );
  const manifest = await Bun.file(join(installed, "package.json")).json();
  manifest.builder.groups = ["publish"];
  if (manifest.builder.runs === "plan") manifest.builder.ends = "app_exists";
  await writeFile(join(installed, "package.json"), JSON.stringify(manifest));
}
const { startInProcessHub } = await import("./support/in-process-hub.ts");
const { catalogFor } = await import("@corbits-builder/hub/plugins/catalog");

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(async () => {
  await hub?.close();
  for (const folder of PLACES)
    await rm(join(ROOT, "plugins", folder), { recursive: true, force: true });
});

// A project with a saved app, whose coordinator the person's first message started.
async function savedApp() {
  const seeded = await hub.seedProject("Publish");
  await hub.seedApp(seeded.path, { "package.json": "{}" });
  await hub.seedCoordinator(seeded);
  return seeded;
}

type Seeded = Awaited<ReturnType<typeof savedApp>>;

// The person's plan, saved through the hub's plans feature.
async function savePlan({ projectId, person }: Seeded, plan: unknown) {
  const { plans, artifacts } = hub.features();
  const caller = {
    kind: "person" as const,
    id: person.userId,
    tenantId: person.tenantId,
  };
  await plans.savePlan(
    caller,
    projectId,
    PlanWrite.assert(plan).steps,
    catalogFor(await artifacts.projectState(caller, projectId)),
  );
}

const publishTab = async (path: string, credentials?: { cookie: string }) =>
  (
    await hub.json<PlanView>(
      hub.call("GET", `${path}/plan`, undefined, credentials),
    )
  ).screens.find(
    ({ plugin, action }) => plugin === "publish" && action === "published",
  );

test("the link to keep a published app reaches only someone who manages the project", async () => {
  const { path, person, projectId } = await savedApp();
  const keep = {
    link: "https://dash.example.com/claim?token=e2e-only-keep-token",
    until: new Date(Date.now() + 60 * 60_000).toISOString(),
    place: "Hoster",
  };
  await hub.call("POST", `${path}/values`, {
    values: { "publish.keep": keep },
  });
  expect((await publishTab(path))?.state).toMatchObject({
    keep: { link: keep.link, place: "Hoster", passed: false },
  });
  const { cookie } = await hub.seedMember(person, projectId, ["read"]);
  expect((await publishTab(path, { cookie }))?.state).toMatchObject({
    keep: null,
  });
});

test("a run's read of the plan lists no screen and nothing prepared for one, since either may hold what no model may read", async () => {
  const { path, projectId, workspace } = await savedApp();
  const keep = {
    link: "https://dash.example.com/claim?token=e2e-only-keep-token",
    until: new Date(Date.now() + 60 * 60_000).toISOString(),
    place: "Hoster",
  };
  await hub.call("POST", `${path}/values`, {
    values: { "publish.keep": keep },
  });
  expect(await publishTab(path)).toBeDefined();
  // The coordinator reads the plan through discover, scoped as the worker scopes its tool calls.
  const open = await hub.services.coordinators.active(projectId);
  if (!open) throw new Error(`${projectId} holds no coordinator`);
  const run = {
    runId: open.runId,
    directorRef: COORDINATOR_REF,
    labels: { workspace, project: projectId },
  };
  const { worker } = hub.features();
  const read = await worker.host.projects.discoverContext({
    run,
    actor: hub.services.access.actorForRun(run),
    projectId,
  });
  expect(read).not.toHaveProperty("screens");
  expect(read).not.toHaveProperty("asked");
  expect(JSON.stringify(read)).not.toContain(keep.link);
});

test("a publish whose early step the person cancelled is paused while a required step is still to do", async () => {
  const seeded = await savedApp();
  const { path } = seeded;
  const at = new Date().toISOString();
  await savePlan(seeded, {
    steps: [
      {
        title: "Publish to Cloudflare",
        plan: "publish-to-cloudflare",
        steps: [
          {
            plugin: "cloudflare",
            action: "ready",
            title: "Check your app is ready for Cloudflare",
            input: {},
            askFirst: false,
            cancelled: { by: "person", at },
          },
          {
            plugin: "cloudflare",
            action: "publish",
            title: "Publish the app to Cloudflare",
            input: {
              instruction:
                "Publish the project's saved app to Cloudflare and report the address people open it at.",
            },
            askFirst: false,
          },
        ],
      },
    ],
  });
  expect((await publishTab(path))?.state).toMatchObject({
    state: { state: "stalled" },
  });
});
