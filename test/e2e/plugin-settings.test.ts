import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { type } from "arktype";
import { sql } from "drizzle-orm";
import {
  PluginSettingsList,
  PluginSettingsValue,
  WorkStanding,
} from "@corbits-builder/schemas/plugin-settings";
import { PlanView, PlanWrite } from "@corbits-builder/schemas/plan";
import { SettingsReceipt } from "@corbits-builder/schemas/settings";
import { PANEL_FOLDER } from "./support/panel-plugin.ts";
import { runEnded } from "@corbits-builder/run-control";
import { COORDINATOR_REF, runRecord } from "./support/runs.ts";

const { catalogFor } = await import("@corbits-builder/hub/plugins/catalog");
const { startInProcessHub, TenantId } =
  await import("./support/in-process-hub.ts");
const { execute, ok, openProject, refused, results, say, turn, user } =
  await import("./support/scripted-project.ts");

const ADA = {
  id: "r1",
  name: "Ada",
  persona: "Editor",
  email: "ada@example.com",
};
const FIRST_READ = "Read the draft as each reviewer would and report it.";
const Context = type({
  plugins: { panel: { enabled: "boolean", values: PluginSettingsValue } },
});
const Facts = type({ facts: "string[]" });
const INSTEAD = "Leave the panel out and check it yourself.";

// A plan step that has the panel review the draft.
const REVIEW = {
  id: "review",
  title: "Review the draft",
  plugin: "panel",
  action: "review",
  input: { instruction: FIRST_READ },
  askFirst: false,
};
const READY = {
  id: "ready",
  title: "Check the panel is ready",
  plugin: "panel",
  action: "ready",
  input: {},
  askFirst: false,
};

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(async () => {
  await hub?.close();
  await rm(PANEL_FOLDER, { recursive: true, force: true });
});

// The person's plan, saved through the hub's plans feature.
async function savePlan(
  features: Pick<
    Awaited<ReturnType<typeof hub.features>>,
    "plans" | "artifacts"
  >,
  person: { tenantId: string; userId: string },
  projectId: string,
  steps: readonly unknown[],
) {
  const { plans, artifacts } = features;
  const caller = {
    kind: "person" as const,
    id: person.userId,
    tenantId: person.tenantId,
  };
  await plans.savePlan(
    caller,
    projectId,
    PlanWrite.assert({ steps }).steps,
    catalogFor(await artifacts.projectState(caller, projectId)),
  );
}

// Saves the panel's settings in the tenant's Settings, as the Settings page does.
const save = (
  tenant: string,
  value: unknown,
  baseVersion: number,
  credentials?: Record<string, string>,
) =>
  hub.call(
    "POST",
    `/api/tenants/${tenant}/settings/tenant/save`,
    {
      command: "save_settings",
      idempotencyKey: randomUUID(),
      fields: { plugins: { panel: { value, baseVersion } } },
    },
    credentials,
  );
const listed = async (tenant: string) =>
  PluginSettingsList.assert(
    await hub.json(hub.call("GET", `/api/tenants/${tenant}/settings/plugins`)),
  ).plugins.find(({ plugin }) => plugin === "panel");
type Seeded = Awaited<ReturnType<typeof hub.seedProject>>;
// The project's coordinator run as the worker scopes its tool calls: the run its project holds open,
// labelled with the project and its workspace.
async function coordinatorScope(seeded: Seeded) {
  const open = await hub.services.coordinators.active(seeded.projectId);
  if (!open) throw new Error(`${seeded.projectId} holds no coordinator`);
  const run = {
    runId: open.runId,
    directorRef: COORDINATOR_REF,
    labels: { workspace: seeded.workspace, project: seeded.projectId },
  };
  return {
    run,
    actor: hub.services.access.actorForRun(run),
    projectId: seeded.projectId,
    tenantId: seeded.workspace,
  };
}
// The project's plugin settings as the coordinator's discover reads them.
const resolved = async (seeded: Seeded) => {
  const { worker } = hub.features();
  const context = await worker.host.projects.discoverContext(
    await coordinatorScope(seeded),
  );
  return Context.assert(context).plugins.panel;
};
// Whether the work may start, as the coordinator's execute asks before it starts it.
async function standing(seeded: Seeded, action: string) {
  const { plans, artifacts } = hub.features();
  const { run, tenantId } = await coordinatorScope(seeded);
  const caller = { kind: "run" as const, id: run.runId, tenantId };
  return WorkStanding.assert(
    await plans.workStanding(
      caller,
      seeded.projectId,
      { plugin: "panel", action },
      catalogFor(await artifacts.projectState(caller, seeded.projectId)),
    ),
  );
}
const workspace = async (name: string) =>
  TenantId.assert(await hub.json(hub.call("POST", "/api/workspaces", { name })))
    .id;
test("each workspace keeps its own plugin settings: three workspaces save apart, and a project reads only its own workspace's", async () => {
  const first = await workspace("First");
  const second = await workspace("Second");
  const a = await hub.seedProject("A", first);
  const b = await hub.seedProject("B", second);
  const third = await hub.seedProject("Third");

  const shown = await listed(first);
  expect(shown).toMatchObject({
    label: "Review panel",
    enabled: true,
    saved: { value: null, version: 0 },
    invalid: [],
  });
  // The list's schema refuses any key past words, controls and defaults, so no guidance is sent.
  expect(shown?.fields.map(({ key }) => key)).toEqual(["strict", "reviewers"]);

  await save(first, { enabled: false, reviewers: [ADA] }, 0);
  await save(third.workspace, { strict: true }, 0);
  expect(await resolved(a)).toEqual({
    enabled: false,
    values: { strict: false, reviewers: [ADA] },
  });
  expect(await resolved(b)).toEqual({
    enabled: true,
    values: { strict: false, reviewers: [] },
  });
  expect(await resolved(third)).toEqual({
    enabled: true,
    values: { strict: true, reviewers: [] },
  });
  expect((await listed(second))?.saved).toEqual({ value: null, version: 0 });

  // A project's own tenant is not a workspace, so its Settings hold no plugin settings.
  await expect(save(a.person.tenantId, { strict: true }, 0)).rejects.toThrow(
    "HTTP 400",
  );
  await expect(listed(a.person.tenantId)).rejects.toThrow("HTTP 400");
});

test("a save refuses what the plugin does not declare or accept, conflicts on a stale version, and keeps a value the plugin no longer accepts until the person replaces it", async () => {
  const seeded = await hub.seedProject("Saves");
  const tenant = seeded.workspace;
  const prototypeKeyed = JSON.parse('{"__proto__": {"enabled": false}}');
  for (const refused of [
    () => save(tenant, { constructor: true }, 0),
    () => save(tenant, { toString: "x" }, 0),
    () => save(tenant, { enabled: "no" }, 0),
    () =>
      hub.call("POST", `/api/tenants/${tenant}/settings/tenant/save`, {
        command: "save_settings",
        idempotencyKey: randomUUID(),
        fields: { plugins: prototypeKeyed },
      }),
  ])
    await expect(refused()).rejects.toThrow("HTTP 400");
  // Settings marks the refused box from the row and property each problem names.
  await expect(
    save(
      tenant,
      {
        reviewers: [
          { id: "r1", name: "Ada", persona: "Editor", email: "not an email" },
          { id: "r2", persona: "Critic" },
        ],
      },
      0,
    ),
  ).rejects.toThrow(
    '"problems":[{"path":[0,"email"],"kind":"email"},{"path":[1,"name"],"kind":"required"}]',
  );

  const first = SettingsReceipt.assert(
    await hub.json(save(tenant, { strict: true }, 0)),
  );
  expect(first.savedFields).toEqual(["plugins"]);
  const stale = SettingsReceipt.assert(
    await hub.json(save(tenant, { strict: false }, 0)),
  );
  expect(stale.conflicts).toEqual([
    {
      field: "plugins",
      plugin: "panel",
      baseVersion: 0,
      currentVersion: 1,
      requestedValue: { strict: false },
      currentValue: { strict: true },
    },
  ]);

  // A declaration that changed under a saved value: the value stays, reported, and counts as its
  // default until the person replaces it.
  const nameless = [{ id: "r2", name: "", persona: "Critic" }];
  await hub.db.execute(
    sql`update settings set fields = jsonb_set(fields, '{plugins,panel,value,reviewers}', ${JSON.stringify(nameless)}::jsonb) where tenant_id = ${tenant} and scope_key = 'tenant'`,
  );
  expect(await listed(tenant)).toMatchObject({
    saved: { value: { strict: true, reviewers: nameless }, version: 1 },
    invalid: ["reviewers"],
  });
  expect((await resolved(seeded)).values.reviewers).toEqual([]);
  await save(tenant, { strict: false, reviewers: nameless }, 1);
  expect((await listed(tenant))?.saved.value).toEqual({
    strict: false,
    reviewers: nameless,
  });
});

test("a project's coordinator reads plugin settings but never saves them, at its workspace or in its own tenant", async () => {
  const seeded = await hub.seedProject("Agent");
  expect((await resolved(seeded)).enabled).toBe(true);
  // A run holds no session, and Settings takes only a signed-in person.
  const saving = (tenant: string) => save(tenant, { enabled: false }, 0, {});
  await expect(saving(seeded.workspace)).rejects.toThrow("HTTP 401");
  await expect(saving(seeded.person.tenantId)).rejects.toThrow("HTTP 401");
  expect((await listed(seeded.workspace))?.saved.version).toBe(0);
});

test("while its plugin is off, execute is told to ask about an open plan step and refused other work, a person's own run and check are refused, and a running specialist's own check still runs", async () => {
  const seeded = await hub.seedProject("Admission");
  const { path, workspace: tenant, projectId } = seeded;
  const specialist = await hub.seedRun(seeded.person, "panel", true);
  await savePlan(hub.features(), seeded.person, projectId, [REVIEW]);
  await save(tenant, { enabled: false }, 0);

  const hint = expect.stringContaining("turned Review panel off in Settings");
  expect(await standing(seeded, "review")).toEqual({
    admitted: false,
    hint,
    ask: "review",
  });
  expect(await standing(seeded, "ready")).toEqual({
    admitted: false,
    hint,
  });
  await expect(
    hub.call("POST", `${path}/plugins/panel/actions/review`, {
      input: { instruction: FIRST_READ },
    }),
  ).rejects.toThrow("plugin_turned_off");
  await expect(
    hub.call("POST", `${path}/checks`, { plugin: "panel", action: "ready" }),
  ).rejects.toThrow("plugin_turned_off");
  // The specialist's own check, as its done check runs it.
  const { checks } = hub.features();
  await checks.run(
    { kind: "run", id: specialist.id, tenantId: seeded.person.tenantId },
    projectId,
    { plugin: "panel", action: "ready" },
    { triggeredBy: `run:${specialist.id}`, waited: true },
  );
});

test("while its plugin is off, a plan step whose run is live is not offered for skip and its run keeps running", async () => {
  const seeded = await hub.seedProject("Live step");
  const { path, workspace: tenant, person, projectId } = seeded;
  await savePlan(hub.features(), seeded.person, projectId, [REVIEW]);
  const run = await hub.seedRun(person, "panel", true);
  await hub.db.execute(
    sql`update run_action set plan_step = 'review' where run_id = ${run.id}`,
  );
  const live = (await runRecord(hub.services.runs, projectId, run.id)).status;
  await save(tenant, { enabled: false }, 0);
  const plan = PlanView.assert(await hub.json(hub.call("GET", `${path}/plan`)));
  expect(plan.steps[0]?.state).toBe("running");

  expect(await standing(seeded, "review")).toEqual({
    admitted: false,
    hint: expect.stringContaining("turned Review panel off in Settings"),
  });
  const after = await runRecord(hub.services.runs, projectId, run.id);
  expect(runEnded(after.status)).toBe(false);
  expect(after.status).toBe(live);
});

test("at a plan step whose plugin is off, execute asks the person, never the coordinator; a typed reply reaches the coordinator and leaves the plugin off and the step open, and skip cancels the step and does nothing else", async () => {
  const project = await openProject({
    start: { idea: "Have my panel read the draft.", title: "Panel" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(user("panel"), say("Tell me when to start.")),
          turn(
            user("open it"),
            execute("c_any", "project", "plugin-off", {
              step: "ready",
              plugin: "panel",
              title: "Review panel",
            }),
          ),
          turn(
            results(refused("c_any", "execute", "was not opened")),
            say("Not opened."),
          ),
          turn(user("check it"), execute("c_reply", "panel", "ready", {})),
          turn(
            results(ok("c_reply", "execute", INSTEAD)),
            say("I will check it myself."),
          ),
          turn(user("check it again"), execute("c_skip", "panel", "ready", {})),
          turn(
            results(ok("c_skip", "execute", "skip")),
            say("Skipped the check."),
          ),
        ],
      },
    },
  });
  try {
    const { hub: served, path } = project;
    await project.heard("Tell me when to start.");
    await savePlan(
      served.features(),
      { tenantId: project.tenantId, userId: served.userId },
      project.projectId,
      [READY],
    );
    const saved = await project.call(
      "POST",
      `/api/tenants/${served.workspaceTenantId}/settings/tenant/save`,
      {
        command: "save_settings",
        idempotencyKey: randomUUID(),
        fields: {
          plugins: { panel: { value: { enabled: false }, baseVersion: 0 } },
        },
      },
    );
    expect(saved.status).toBe(200);
    // What the coordinator's discover reads, scoped as the worker scopes its tool calls.
    const discovered = async () => {
      const run = {
        runId: project.coordinatorRunId(),
        directorRef: COORDINATOR_REF,
        labels: {
          workspace: served.workspaceTenantId,
          project: project.projectId,
        },
      };
      const { worker } = served.features();
      return worker.host.projects.discoverContext({
        run,
        actor: served.services().access.actorForRun(run),
        projectId: project.projectId,
      });
    };
    const before = await discovered();
    const ready = async () =>
      PlanView.assert((await project.call("GET", `${path}/plan`)).body)
        .steps[0];
    const asked = {
      plugin: "project",
      action: "plugin-off",
      input: { step: "ready", plugin: "panel", title: "Review panel" },
    };

    await project.say("open it");
    await project.heard("Not opened.");

    await project.say("check it");
    const reply = await project.question();
    expect(reply.asked).toEqual(asked);
    const replied = await project.answer(reply.gateRef, { reply: INSTEAD });
    expect(replied.status).toBe(200);
    await project.heard("I will check it myself.");
    expect(Context.assert(await discovered()).plugins.panel.enabled).toBe(
      false,
    );
    expect(await ready()).not.toHaveProperty("cancelled");
    expect((await ready())?.state).not.toBe("done");
    expect(await project.actionsRun()).toEqual([]);

    await project.say("check it again");
    const skip = await project.question();
    expect(skip.asked).toEqual(asked);
    const skipped = await project.answer(skip.gateRef, {
      output: { chose: "skip" },
    });
    expect(skipped.status).toBe(200);
    await project.heard("Skipped the check.");
    expect(await ready()).toHaveProperty("cancelled");
    expect((await ready())?.state).not.toBe("done");
    expect(await project.actionsRun()).toEqual([]);
    const after = await discovered();
    expect(Facts.assert(after).facts).toEqual(Facts.assert(before).facts);
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);
