import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { type } from "arktype";
import { sql } from "drizzle-orm";
import { grant } from "@intx/db/schema";
import {
  PluginSettingsList,
  PluginSettingsValue,
  WorkStanding,
} from "@corbits-builder/schemas/plugin-settings";
import { PlanView } from "@corbits-builder/schemas/plan";
import { SettingsReceipt } from "@corbits-builder/schemas/settings";
import { PANEL_FOLDER } from "./support/panel-plugin.ts";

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
const resolved = async (path: string, credentials?: Record<string, string>) =>
  Context.assert(
    await hub.json(
      hub.call("GET", `${path}/discover-context`, undefined, credentials),
    ),
  ).plugins.panel;
const workspace = async (name: string) =>
  TenantId.assert(await hub.json(hub.call("POST", "/api/workspaces", { name })))
    .id;
const standing = async (
  path: string,
  action: string,
  credentials: Record<string, string>,
) =>
  WorkStanding.assert(
    await hub.json(
      hub.call(
        "POST",
        `${path}/work-admission`,
        { plugin: "panel", action },
        credentials,
      ),
    ),
  );

test("each workspace keeps its own plugin settings: sibling workspaces and a legacy root workspace save apart, and a project reads only its own workspace's", async () => {
  const first = await workspace("First");
  const second = await workspace("Second");
  const a = await hub.seedProject("A", first);
  const b = await hub.seedProject("B", second);
  const legacy = await hub.seedProject("Legacy");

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
  await save(legacy.workspace, { strict: true }, 0);
  expect(await resolved(a.path)).toEqual({
    enabled: false,
    values: { strict: false, reviewers: [ADA] },
  });
  expect(await resolved(b.path)).toEqual({
    enabled: true,
    values: { strict: false, reviewers: [] },
  });
  expect(await resolved(legacy.path)).toEqual({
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
  const { workspace: tenant, path } = await hub.seedProject("Saves");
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
    sql`update sb_settings set fields = jsonb_set(fields, '{plugins,panel,value,reviewers}', ${JSON.stringify(nameless)}::jsonb) where tenant_id = ${tenant} and scope_key = 'tenant'`,
  );
  expect(await listed(tenant)).toMatchObject({
    saved: { value: { strict: true, reviewers: nameless }, version: 1 },
    invalid: ["reviewers"],
  });
  expect((await resolved(path)).values.reviewers).toEqual([]);
  await save(tenant, { strict: false, reviewers: nameless }, 1);
  expect((await listed(tenant))?.saved.value).toEqual({
    strict: false,
    reviewers: nameless,
  });
});

test("a project's coordinator reads plugin settings but never saves them, at its workspace or in its own tenant", async () => {
  const seeded = await hub.seedProject("Agent");
  const { headers: coordinator } = await hub.seedCoordinator(seeded);
  expect((await resolved(seeded.path, coordinator)).enabled).toBe(true);
  const saving = (tenant: string) =>
    save(tenant, { enabled: false }, 0, coordinator);
  // Its run token holds only for its own tenant, and Settings takes only a signed-in person.
  await expect(saving(seeded.workspace)).rejects.toThrow(
    "Token is not valid for this tenant",
  );
  await expect(saving(seeded.person.tenantId)).rejects.toThrow("HTTP 401");
  expect((await listed(seeded.workspace))?.saved.version).toBe(0);
});

test("while its plugin is off, execute is told to ask about an open plan step and refused other work, a person's own run and check are refused, and a running specialist's own check still runs", async () => {
  const seeded = await hub.seedProject("Admission");
  const { path, workspace: tenant } = seeded;
  const { headers: coordinator } = await hub.seedCoordinator(seeded);
  const specialist = await hub.seedRun(seeded.person, "panel", true);
  await hub.db.execute(
    sql`insert into sb_run_action (run_id, tenant_id, project_id, plugin, action) values (${specialist.id}, ${seeded.person.tenantId}, ${seeded.projectId}, 'panel', 'review')`,
  );
  await hub.db.insert(grant).values({
    id: randomUUID(),
    tenantId: seeded.person.tenantId,
    principalId: specialist.principalId,
    resource: `sb-project:${seeded.projectId}`,
    action: "read",
    effect: "allow",
    origin: "system",
  });
  await hub.call("PUT", `${path}/plan`, { steps: [REVIEW] });
  await save(tenant, { enabled: false }, 0);

  const hint = expect.stringContaining("turned Review panel off in Settings");
  expect(await standing(path, "review", coordinator)).toEqual({
    admitted: false,
    hint,
    ask: "review",
  });
  expect(await standing(path, "ready", coordinator)).toEqual({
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
  const own = await hub.call(
    "POST",
    `${path}/check-runs`,
    { plugin: "panel", action: "ready" },
    await hub.runHeaders(specialist.principalId),
  );
  expect(own.status).toBe(200);
});

test("while its plugin is off, a plan step whose run is live is not offered for skip and its run keeps running", async () => {
  const seeded = await hub.seedProject("Live step");
  const { path, workspace: tenant, person, projectId } = seeded;
  const { headers: coordinator } = await hub.seedCoordinator(seeded);
  await hub.call("PUT", `${path}/plan`, { steps: [REVIEW] });
  const run = await hub.seedRun(person, "panel", true);
  await hub.db.execute(
    sql`insert into sb_run_action (run_id, tenant_id, project_id, plugin, action, plan_step) values (${run.id}, ${person.tenantId}, ${projectId}, 'panel', 'review', 'review')`,
  );
  await save(tenant, { enabled: false }, 0);
  const plan = PlanView.assert(await hub.json(hub.call("GET", `${path}/plan`)));
  expect(plan.steps[0]?.state).toBe("running");

  expect(await standing(path, "review", coordinator)).toEqual({
    admitted: false,
    hint: expect.stringContaining("turned Review panel off in Settings"),
  });
  const status = await hub.db.execute(
    sql`select status from workflow_run where id = ${run.id}`,
  );
  expect([...status]).toEqual([{ status: "running" }]);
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
    await project.call("PUT", `${path}/plan`, { steps: [READY] });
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
    const before = await project.call("GET", `${path}/discover-context`);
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
    const replied = await project.answer(reply.signalName, { reply: INSTEAD });
    expect(replied.status).toBe(200);
    await project.heard("I will check it myself.");
    const context = await project.call("GET", `${path}/discover-context`);
    expect(Context.assert(context.body).plugins.panel.enabled).toBe(false);
    expect(await ready()).not.toHaveProperty("cancelled");
    expect((await ready())?.state).not.toBe("done");
    expect(await project.actionsRun()).toEqual([]);

    await project.say("check it again");
    const skip = await project.question();
    expect(skip.asked).toEqual(asked);
    const skipped = await project.answer(skip.signalName, {
      output: { chose: "skip" },
    });
    expect(skipped.status).toBe(200);
    await project.heard("Skipped the check.");
    expect(await ready()).toHaveProperty("cancelled");
    expect((await ready())?.state).not.toBe("done");
    expect(await project.actionsRun()).toEqual([]);
    const after = await project.call("GET", `${path}/discover-context`);
    expect(Facts.assert(after.body).facts).toEqual(
      Facts.assert(before.body).facts,
    );
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);
