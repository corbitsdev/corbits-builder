import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { type } from "arktype";
import { and, eq, sql } from "drizzle-orm";
import { createArtifact } from "@corbits/artifacts";
import { principal } from "@intx/db/schema";
import { CATALOG } from "@corbits-builder/hub/plugins/catalog";
import {
  ApprovalRound,
  ApprovalRoundList,
  StartApprovalRound,
} from "@corbits-builder/schemas/approval-round";
import { SettingsRecord } from "@corbits-builder/schemas/settings";
import { startInProcessHub, TenantId } from "./support/in-process-hub.ts";
import {
  call,
  execute,
  ok,
  openProject,
  refused,
  results,
  say,
  turn,
  user,
  type ScriptedProject,
} from "./support/scripted-project.ts";

const PACKAGE = {
  manifest: {
    audience: "Budget approver",
    decisionNeeded: "Approve the first release",
    tone: "Plain",
    length: "1 slide",
    sources: [
      {
        artifactId: "11111111-1111-4111-8111-111111111111",
        kind: "build_plan",
        title: "Build plan",
        version: 1,
        sha256: "a".repeat(64),
      },
    ],
  },
  deck: { slides: [{ layout: "title", title: "Bakery orders" }] },
  pptxBase64: Buffer.from("pptx").toString("base64"),
  pdfBase64: Buffer.from("%PDF-1.4").toString("base64"),
};
const PRIYA = { name: "Priya Nair", persona: "Budget approver" };
const SHARED = StartApprovalRound.assert({
  packageVersion: 1,
  expiry: "7d",
  reviewers: [PRIYA],
});
// The runs an admitted execute reports it started.
const StartedRuns = type("string.json.parse").to({
  runs: type({ runId: "string" }).array(),
});
const Preferred = type({
  fields: {
    preferences: { value: "Record<string, string>", version: "number" },
  },
});
const MIGRATION = resolve(
  import.meta.dir,
  "../../apps/hub/src/db/migrations/0043_drop_workspace_reviewers.sql",
);
// The plugin the host supplies reviews to, as the hub finds it.
const OWNER = CATALOG.screens.find(({ builder }) =>
  builder.host?.includes("reviews"),
)?.plugin;
if (OWNER === undefined) throw new Error("No plugin takes reviews");
const owner = OWNER;
// A plan step that runs one of the plugin's screens.
const step = (id: string, action: string, input: object) => ({
  id,
  title: id,
  plugin: owner,
  action,
  input,
  askFirst: false,
});
const MARKS = `(length(%s.plan::text) - length(replace(%s.plan::text, '"answered"', '')))`;
// A failure past the question's claim, made in the test's own database, not in the hub.
const FAIL_MARK = `
create sequence if not exists e2e_fail_mark;
create or replace function e2e_fail_mark() returns trigger language plpgsql as $$
begin
  if nextval('e2e_fail_mark') = 1 then raise exception 'e2e: the plan step was not marked'; end if;
  return new;
end $$;
create or replace trigger e2e_fail_mark before update of plan on project for each row
  when (${MARKS.replaceAll("%s", "new")} > ${MARKS.replaceAll("%s", "old")})
  execute function e2e_fail_mark();`;

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(() => hub?.close());

type Person = { tenantId: string; principalId: string };

// Files the package version 1 a round shares, as the presenter would.
const filePackage = (db: typeof hub.db, person: Person) =>
  db.transaction((tx) =>
    createArtifact(tx, {
      scope: person,
      ownerPrincipalId: person.principalId,
      kind: "approval_package",
      title: "Approval package",
      content: JSON.stringify(PACKAGE),
      source: { origin: "manual" },
    }),
  );

const listed = async (path: string) =>
  ApprovalRoundList.assert(
    await hub.json(hub.call("GET", `${path}/approval-rounds`)),
  );

const pluginSettings = async (workspace: string) =>
  SettingsRecord.assert(
    await hub.json(
      hub.call("GET", `/api/tenants/${workspace}/settings/tenant`),
    ),
  ).fields.plugins?.[owner];

const turnOff = async (workspace: string) => {
  const saved = await pluginSettings(workspace);
  let version = 0;
  if (saved !== undefined) version = saved.version;
  await hub.call("POST", `/api/tenants/${workspace}/settings/tenant/save`, {
    command: "save_settings",
    idempotencyKey: crypto.randomUUID(),
    fields: {
      plugins: { [owner]: { value: { enabled: false }, baseVersion: version } },
    },
  });
};

test("project approval rounds require a session and are listed without caching", async () => {
  const { path } = await hub.seedProject("Approval rounds");
  const url = `${path}/approval-rounds`;
  await expect(hub.call("GET", url, undefined, {})).rejects.toThrow("HTTP 401");

  const response = await hub.call("GET", url);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const { rounds } = ApprovalRoundList.assert(await response.json());
  expect(rounds).toEqual([]);
});

test("migration 0043 drops the approvals preference, so a person who picked it can save their preferences again", async () => {
  const { id: workspace } = TenantId.assert(
    await hub.json(hub.call("POST", "/api/workspaces", { name: "Picked" })),
  );
  const me = `/api/tenants/${workspace}/settings/me`;
  const saveReplies = (value: Record<string, string>, baseVersion: number) =>
    hub.call("POST", `${me}/save`, {
      command: "save_settings",
      idempotencyKey: crypto.randomUUID(),
      fields: { preferences: { value, baseVersion } },
    });
  await saveReplies({ replies: "concise" }, 0);
  // What an earlier pick of the approvals preference left in the stored row.
  await hub.db.execute(
    sql`update sb_settings set fields = jsonb_set(fields, '{preferences,value,experimental_approvals}', '"yes"') where tenant_id = ${workspace} and scope_key like 'principal:%'`,
  );

  const migration = await readFile(MIGRATION, "utf8");
  for (const statement of migration.split("--> statement-breakpoint"))
    await hub.db.execute(sql.raw(statement));

  const stored = Preferred.assert(await hub.json(hub.call("GET", me))).fields
    .preferences;
  expect(stored.value).toEqual({ replies: "concise" });
  // The Settings page sends back the whole stored map with the one new pick.
  await saveReplies(
    Object.assign({}, stored.value, { replies: "detailed" }),
    stored.version,
  );
});

test("a person who manages only the project still saves a shared reviewer to the workspace, as before the reviewers moved", async () => {
  const seeded = await hub.seedProject("Saving reviewers");
  await filePackage(hub.db, seeded.person);
  const member = await hub.seedMember(seeded.person, seeded.projectId, [
    "read",
    "manage",
  ]);
  await hub.call(
    "POST",
    `${seeded.path}/approval-rounds`,
    {
      packageVersion: 1,
      expiry: "7d",
      reviewers: [Object.assign({ saveToWorkspace: true }, PRIYA)],
    },
    { cookie: member.cookie },
  );
  const saved = await pluginSettings(seeded.workspace);
  expect(saved?.value["reviewers"]).toEqual([
    { id: expect.any(String), name: PRIYA.name, persona: PRIYA.persona },
  ]);
  // The sign-off form's saved reviewers are the ones the workspace now keeps.
  expect((await listed(seeded.path)).workspaceReviewers).toEqual([
    { id: expect.any(String), name: PRIYA.name, persona: PRIYA.persona },
  ]);
});

test("with the plugin off, a new round is refused and not offered while the rounds already shared stay readable and workable", async () => {
  const seeded = await hub.seedProject("Turned off");
  await filePackage(hub.db, seeded.person);
  const round = ApprovalRound.assert(
    await hub.json(hub.call("POST", `${seeded.path}/approval-rounds`, SHARED)),
  );
  const [reviewer] = round.reviewers;
  if (reviewer === undefined) throw new Error("The round has no reviewer");
  expect((await listed(seeded.path)).canStart).toBe(true);
  await turnOff(seeded.workspace);

  await expect(
    hub.call("POST", `${seeded.path}/approval-rounds`, SHARED),
  ).rejects.toThrow("plugin_turned_off");
  const off = await listed(seeded.path);
  expect(off.canStart).toBe(false);
  expect(off.rounds.map(({ roundId }) => roundId)).toEqual([round.roundId]);
  const zip = await hub.call(
    "GET",
    `${seeded.path}/packages/1/zip?roundId=${round.roundId}&reviewerId=${reviewer.id}`,
  );
  expect(zip.headers.get("content-type")).toContain("zip");
  await hub.call(
    "POST",
    `${seeded.path}/approval-rounds/${round.roundId}/reviewers/${reviewer.id}/decision`,
    { outcome: "approve" },
  );
  const settled = ApprovalRound.assert(
    await hub.json(
      hub.call(
        "POST",
        `${seeded.path}/approval-rounds/${round.roundId}/settle`,
        {},
      ),
    ),
  );
  expect(settled.status).toBe("settled");
});

// Files the package in a scripted project, as its person.
async function fileProjectPackage(project: ScriptedProject) {
  await filePackage(project.hub.db, {
    tenantId: project.tenantId,
    principalId: await projectPerson(project),
  });
}

// The principal of the person who started the project, in its tenant.
async function projectPerson(project: ScriptedProject) {
  const [first] = await project.hub.db
    .select({ id: principal.id })
    .from(principal)
    .where(
      and(eq(principal.tenantId, project.tenantId), eq(principal.kind, "user")),
    );
  if (first === undefined) throw new Error("The project has no person");
  return first.id;
}

// Turns the plugin off in the project's workspace Settings, as the person.
async function turnOffIn(project: ScriptedProject) {
  const settings = `/api/tenants/${project.hub.workspaceTenantId}/settings/tenant`;
  const before = await project.call("GET", settings);
  const saved = SettingsRecord.assert(before.body).fields.plugins?.[owner];
  let version = 0;
  if (saved !== undefined) version = saved.version;
  await project.call("POST", `${settings}/save`, {
    command: "save_settings",
    idempotencyKey: crypto.randomUUID(),
    fields: {
      plugins: { [owner]: { value: { enabled: false }, baseVersion: version } },
    },
  });
}

// Fails the next plan write that marks a step answered, once each time it is armed.
async function failNextMark(project: ScriptedProject) {
  const { db } = project.hub;
  await db.execute(sql.raw(FAIL_MARK));
  await db.execute(sql`select setval('e2e_fail_mark', 1, false)`);
}

async function projectRounds(project: ScriptedProject) {
  const reply = await project.call("GET", `${project.path}/approval-rounds`);
  return ApprovalRoundList.assert(reply.body).rounds;
}

// Starts the round as the sign-off screen does once the person picks the reviewers.
async function startRound(project: ScriptedProject) {
  const reply = await project.call(
    "POST",
    `${project.path}/approval-rounds`,
    SHARED,
  );
  return ApprovalRound.assert(reply.body);
}

// The sign-off answer in which the person gave every reviewer of the round the one choice.
const decidedBy = (
  round: typeof ApprovalRound.infer,
  choice: "approve" | "feedback" | "skip",
) => ({
  roundId: round.roundId,
  packageVersion: round.packageVersion,
  reviewers: round.reviewers.map((reviewer) => ({
    reviewerId: reviewer.id,
    name: reviewer.name,
    persona: reviewer.persona,
    choice,
  })),
});

test("with the plugin off, its sign-off step shows the Skip screen instead of the sign-off and opens no round", async () => {
  const project = await openProject({
    start: { idea: "A bakery order book.", title: "Bakery orders" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(user("bakery"), say("Ready.")),
          turn(
            user("get sign-off"),
            call("c_sign_off", "execute", {
              plugin: owner,
              action: "sign-off",
              input: {},
              step: "sign-off",
            }),
          ),
        ],
      },
    },
  });
  try {
    await project.heard("Ready.");
    await fileProjectPackage(project);
    await project.call("PUT", `${project.path}/plan`, {
      steps: [step("sign-off", "sign-off", {})],
    });
    await turnOffIn(project);
    await project.say("get sign-off");

    const held = await project.question();
    expect(held.asked).toMatchObject({
      plugin: "project",
      action: "plugin-off",
      input: { step: "sign-off", plugin: owner },
    });
    expect(await projectRounds(project)).toHaveLength(0);
  } finally {
    await project.close();
  }
}, 600_000);

test("a sign-off answer retried after a failure past its claim keeps the one round its screen started", async () => {
  const project = await openProject({
    start: { idea: "A bakery order book.", title: "Bakery orders" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(user("bakery"), say("Ready.")),
          turn(
            user("get sign-off"),
            execute("c_sign_off", owner, "sign-off", {}),
          ),
          turn(results(ok("c_sign_off", "execute")), say("Done.")),
        ],
      },
    },
  });
  try {
    await project.heard("Ready.");
    await fileProjectPackage(project);
    await project.call("PUT", `${project.path}/plan`, {
      steps: [step("sign-off", "sign-off", {})],
    });
    await project.say("get sign-off");

    const signOff = await project.question();
    const round = await startRound(project);
    const output = decidedBy(round, "skip");
    await failNextMark(project);
    expect((await project.answer(signOff.signalName, { output })).status).toBe(
      500,
    );
    expect((await project.answer(signOff.signalName, { output })).status).toBe(
      200,
    );
    expect(
      (await projectRounds(project)).map(({ roundId }) => roundId),
    ).toEqual([round.roundId]);
    await project.heard("Done.");
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("answering sign-off after its screen starts a round records each reviewer's decision on the round", async () => {
  const project = await openProject({
    start: { idea: "A bakery order book.", title: "Bakery orders" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(user("bakery"), say("Ready.")),
          turn(
            user("get sign-off"),
            execute("c_sign_off", owner, "sign-off", {}),
          ),
          turn(results(ok("c_sign_off", "execute")), say("Signed off.")),
        ],
      },
    },
  });
  try {
    await project.heard("Ready.");
    await fileProjectPackage(project);
    await project.say("get sign-off");
    const signOff = await project.question();
    expect(signOff.asked).toMatchObject({ action: "sign-off" });
    const round = await startRound(project);
    const priya = round.reviewers[0];
    if (priya === undefined) throw new Error("No reviewer in the round");
    const notes = "Say where the Saturday staffing numbers come from.";
    // What the sign-off screen sends before it answers.
    await project.call(
      "POST",
      `${project.path}/approval-rounds/${round.roundId}/reviewers/${priya.id}/decision`,
      { outcome: "request_changes", note: notes },
    );
    const answered = await project.answer(signOff.signalName, {
      output: {
        roundId: round.roundId,
        packageVersion: 1,
        reviewers: [
          {
            reviewerId: priya.id,
            name: priya.name,
            persona: priya.persona,
            choice: "feedback",
            notes,
          },
        ],
      },
    });
    expect(answered.status).toBe(200);
    const [decided] = await projectRounds(project);
    expect(decided?.reviewers[0]?.decision).toMatchObject({
      outcome: "request_changes",
      note: notes,
    });
    await project.heard("Signed off.");
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("a sign-off asked while the plugin was on starts no round once the plugin is turned off", async () => {
  const project = await openProject({
    start: { idea: "A bakery order book.", title: "Bakery orders" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(user("bakery"), say("Ready.")),
          turn(
            user("get sign-off"),
            execute("c_sign_off", owner, "sign-off", {}),
          ),
        ],
      },
    },
  });
  try {
    await project.heard("Ready.");
    await fileProjectPackage(project);
    await project.say("get sign-off");
    await project.question();
    await turnOffIn(project);

    // What the sign-off screen sends when the person shares with the reviewers.
    const started = await project.call(
      "POST",
      `${project.path}/approval-rounds`,
      SHARED,
    );
    expect(started.status).toBe(409);
    expect(started.body).toMatchObject({ code: "plugin_turned_off" });
    expect(await projectRounds(project)).toHaveLength(0);
  } finally {
    await project.close();
  }
}, 600_000);

const WAITS = "waits for: Get stakeholder approval";

// Files a document of the kind in a scripted project, as its person.
async function fileAs(
  project: ScriptedProject,
  kind: string,
  content: string,
  origin: "manual" | "workflow",
) {
  const person = {
    tenantId: project.tenantId,
    principalId: await projectPerson(project),
  };
  return project.hub.db.transaction((tx) =>
    createArtifact(tx, {
      scope: person,
      ownerPrincipalId: person.principalId,
      kind,
      title: kind,
      content,
      source: { origin },
    }),
  );
}

// Files the requirements and build plan, so the build's own requirements hold.
async function fileBuildPlan(project: ScriptedProject) {
  await fileAs(project, "product_requirements", "# Bakery orders", "manual");
  return fileAs(project, "build_plan", "# Bakery orders", "manual");
}

// The person chooses a design and approves the build plan through the hub, so only the build's
// wait on sign-off is left. A design option is filed as a designer run files one.
async function approveBuild(project: ScriptedProject) {
  const plan = await fileBuildPlan(project);
  const option = await fileAs(
    project,
    "design_option",
    JSON.stringify({
      files: {
        "DESIGN.md": "# Warm counter",
        "designs/index.html": "<h1>Bakery orders</h1>",
      },
    }),
    "workflow",
  );
  const chosen = await project.call("POST", `${project.path}/design-choice`, {
    artifactId: option.id,
    version: option.version,
  });
  expect(chosen.status).toBe(200);
  await project.heard("Design noted.");
  const approved = await project.call(
    "POST",
    `${project.path}/artifacts/${plan.id}/approval`,
    { version: plan.version },
  );
  expect(approved).toMatchObject({ status: 200 });
  await project.heard("Approval noted.");
}

// The coordinator's turns for the hub's notes of the person's design choice and approval.
const BUILD_APPROVED = [
  turn(user(), say("Design noted.")),
  turn(user(), say("Approval noted.")),
];

const plannedSteps = async (project: ScriptedProject) =>
  (
    await project.hub.client.projectPlan(project.tenantId, project.projectId)
  ).steps.flatMap((step) => ("steps" in step ? step.steps : [step]));

const stepTitled = async (project: ScriptedProject, title: string) => {
  const found = (await plannedSteps(project)).find(
    (step) => step.title === title,
  );
  if (found === undefined) throw new Error(`No step ${title}`);
  return found;
};

test("on the web app starter, the build waits for stakeholder approval until it is declined", async () => {
  const project = await openProject({
    start: { idea: "A bakery order book.", title: "Bakery orders" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(
            user("bakery"),
            call("c_add", "plan", { operation: "add", plan: "build-web-app" }),
          ),
          turn(results(ok("c_add", "plan")), say("Planned.")),
          turn(
            user("add a step"),
            call("c_step", "plan", {
              operation: "add",
              steps: [
                {
                  title: "Write release notes",
                  plugin: "writer",
                  action: "write",
                  input: {
                    kind: "release_notes",
                    title: "Release notes",
                    instruction:
                      "Write release notes for the bakery order book app as built.",
                  },
                },
              ],
            }),
          ),
          turn(results(ok("c_step", "plan")), say("Added.")),
          turn(
            user("build it"),
            execute("c_build", "coder", "build", {
              instruction:
                "Build the bakery order book the requirements describe.",
            }),
          ),
          // The build plan is not approved and no design is chosen, so the go-ahead holds the
          // build as well as sign-off, and execute refuses instead of opening sign-off.
          turn(
            results(
              refused(
                "c_build",
                "execute",
                `The plan step "Build the app" asks for the person's go-ahead first`,
              ),
            ),
            say("Waiting for sign-off."),
          ),
          turn(user("declined the plan step"), say("Skipped.")),
        ],
      },
    },
  });
  try {
    await project.heard("Planned.");
    const titles = (await plannedSteps(project)).map(({ title }) => title);
    const at = titles.indexOf("Get stakeholder approval");
    expect(titles.slice(at - 1, at + 2)).toEqual([
      "Write the build plan",
      "Get stakeholder approval",
      "Build the app",
    ]);
    // Adding a step saves the whole plan again, and the build keeps its wait.
    await project.say("add a step");
    await project.heard("Added.");
    expect(await stepTitled(project, "Build the app")).toMatchObject({
      after: expect.any(String),
    });
    await fileBuildPlan(project);
    expect(await stepTitled(project, "Build the app")).toMatchObject({
      state: "waiting",
      needs: expect.arrayContaining([WAITS]),
    });
    await project.say("build it");
    await project.heard("Waiting for sign-off.");

    const signOff = await stepTitled(project, "Get stakeholder approval");
    await project.call(
      "POST",
      `${project.path}/plan/steps/${signOff.id}/decline`,
    );
    await project.heard("Skipped.");
    expect(await stepTitled(project, "Get stakeholder approval")).toMatchObject(
      { state: "skipped", finished: true },
    );
    expect((await stepTitled(project, "Build the app")).needs).not.toContain(
      WAITS,
    );
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

const BUILD = {
  instruction: "Build the bakery order book the requirements describe.",
};

test("on the web app starter, starting the build opens sign-off before any package, picked reviewers keep the build held and Skip releases it", async () => {
  const project = await openProject({
    start: { idea: "A bakery order book.", title: "Bakery orders" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(
            user("bakery"),
            call("c_add", "plan", { operation: "add", plan: "build-web-app" }),
          ),
          turn(results(ok("c_add", "plan")), say("Planned.")),
          ...BUILD_APPROVED,
          turn(user("build it"), execute("c_build", "coder", "build", BUILD)),
          turn(results(ok("c_build", "execute")), say("Reviewers picked.")),
          turn(
            user("build again"),
            execute("c_build_again", "coder", "build", BUILD),
          ),
          turn(results(ok("c_build_again", "execute")), say("Skipped.")),
          turn(user("declined the plan step"), say("Noted.")),
          turn(
            user("build now"),
            execute("c_build_now", "coder", "build", BUILD),
          ),
          turn(
            results(ok("c_build_now", "execute", '"started":true')),
            say("Building."),
          ),
          // The notice that the coder this test stops has ended.
          turn(user(), say("The coder has stopped.")),
        ],
      },
      coder: {
        role: "coder",
        turns: [
          turn(
            user("bakery order book"),
            call("coder_wait", "run_shell", {
              command: "sleep 120",
              timeout: 180_000,
            }),
          ),
        ],
      },
    },
  });
  try {
    await project.heard("Planned.");
    await approveBuild(project);
    expect(await stepTitled(project, "Build the app")).toMatchObject({
      needs: [WAITS],
    });
    await project.say("build it");
    const first = await project.question();
    expect(first.asked).toMatchObject({
      plugin: owner,
      action: "sign-off",
      input: {},
    });
    expect(await project.actionsRun()).toEqual([]);
    const signOff = await stepTitled(project, "Get stakeholder approval");

    const picked = await project.answer(first.signalName, {
      output: { chose: "reviewers", reviewers: SHARED.reviewers },
    });
    expect(picked.status).toBe(200);
    await project.heard("Reviewers picked.");
    expect(await stepTitled(project, "Get stakeholder approval")).toMatchObject(
      { finished: false },
    );
    expect(await stepTitled(project, "Build the app")).toMatchObject({
      needs: expect.arrayContaining([WAITS]),
    });

    await project.say("build again");
    const again = await project.question();
    expect(again.asked).toMatchObject({ plugin: owner, action: "sign-off" });
    const skipped = await project.answer(again.signalName, {
      output: { chose: "skip", step: signOff.id },
    });
    expect(skipped.status).toBe(200);
    await project.heard("Noted.");
    expect(await stepTitled(project, "Get stakeholder approval")).toMatchObject(
      { state: "skipped", finished: true },
    );
    // With the design chosen and the build plan approved, nothing holds the build any more.
    expect((await stepTitled(project, "Build the app")).needs).toBeUndefined();
    expect(await project.actionsRun()).toEqual([]);
    await project.say("build now");
    await project.heard("Building.");
    expect(await project.actionsRun()).toEqual(["coder build"]);
    await project.until("the coder at work", async () =>
      project.asked("coder") === 1 ? true : undefined,
    );
    const [coder] = StartedRuns.assert(
      project.resultOf("c_build_now").text,
    ).runs;
    if (coder === undefined) throw new Error("The build started no run");
    await project.hub.client.stopRun(
      project.tenantId,
      project.projectId,
      coder.runId,
    );
    await project.heard("The coder has stopped.");
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("on the web app starter with the plugin off, starting the build opens the Skip screen for stakeholder approval and Skip lets the build start", async () => {
  const project = await openProject({
    start: { idea: "A bakery order book.", title: "Bakery orders" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(
            user("bakery"),
            call("c_add", "plan", { operation: "add", plan: "build-web-app" }),
          ),
          turn(results(ok("c_add", "plan")), say("Planned.")),
          ...BUILD_APPROVED,
          turn(user("build it"), execute("c_build", "coder", "build", BUILD)),
          turn(results(ok("c_build", "execute", "skip")), say("Skipped.")),
          turn(
            user("build now"),
            execute("c_build_now", "coder", "build", BUILD),
          ),
          turn(
            results(ok("c_build_now", "execute", '"started":true')),
            say("Building."),
          ),
          // The notice that the coder this test stops has ended.
          turn(user(), say("The coder has stopped.")),
        ],
      },
      coder: {
        role: "coder",
        turns: [
          turn(
            user("bakery order book"),
            call("coder_wait", "run_shell", {
              command: "sleep 120",
              timeout: 180_000,
            }),
          ),
        ],
      },
    },
  });
  try {
    await project.heard("Planned.");
    await approveBuild(project);
    await turnOffIn(project);
    const signOff = await stepTitled(project, "Get stakeholder approval");

    await project.say("build it");
    const held = await project.question();
    expect(held.asked).toMatchObject({
      plugin: "project",
      action: "plugin-off",
      input: { step: signOff.id, plugin: owner },
    });
    const skipped = await project.answer(held.signalName, {
      output: { chose: "skip" },
    });
    expect(skipped.status).toBe(200);
    await project.heard("Skipped.");
    expect(await stepTitled(project, "Get stakeholder approval")).toMatchObject(
      { state: "cancelled", finished: true },
    );
    expect(await project.actionsRun()).toEqual([]);

    await project.say("build now");
    await project.heard("Building.");
    expect(await project.actionsRun()).toEqual(["coder build"]);
    await project.until("the coder at work", async () =>
      project.asked("coder") === 1 ? true : undefined,
    );
    const [coder] = StartedRuns.assert(
      project.resultOf("c_build_now").text,
    ).runs;
    if (coder === undefined) throw new Error("The build started no run");
    await project.hub.client.stopRun(
      project.tenantId,
      project.projectId,
      coder.runId,
    );
    await project.heard("The coder has stopped.");
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

// Records each reviewer's decision on the round, as the sign-off screen does before it answers.
async function record(
  project: ScriptedProject,
  round: typeof ApprovalRound.infer,
  outcome: "approve" | "request_changes",
) {
  for (const reviewer of round.reviewers)
    await project.call(
      "POST",
      `${project.path}/approval-rounds/${round.roundId}/reviewers/${reviewer.id}/decision`,
      { outcome },
    );
}

test("on the web app starter, Feedback keeps stakeholder approval open and Approve lets the build start", async () => {
  const project = await openProject({
    start: { idea: "A bakery order book.", title: "Bakery orders" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(
            user("bakery"),
            call("c_add", "plan", { operation: "add", plan: "build-web-app" }),
          ),
          turn(results(ok("c_add", "plan")), say("Planned.")),
          ...BUILD_APPROVED,
          turn(
            user("get sign-off"),
            execute("c_sign_off", owner, "sign-off", {}),
          ),
          turn(results(ok("c_sign_off", "execute")), say("Feedback noted.")),
          turn(user("build it"), execute("c_build", "coder", "build", BUILD)),
          turn(results(ok("c_build", "execute")), say("Signed off.")),
        ],
      },
    },
  });
  try {
    await project.heard("Planned.");
    await approveBuild(project);
    await fileProjectPackage(project);
    await project.say("get sign-off");
    const signOff = await project.question();
    const round = await startRound(project);
    expect(await stepTitled(project, "Build the app")).toMatchObject({
      state: "waiting",
      needs: expect.arrayContaining([WAITS]),
    });

    await record(project, round, "request_changes");
    const feedback = await project.answer(signOff.signalName, {
      output: decidedBy(round, "feedback"),
    });
    expect(feedback.status).toBe(200);
    await project.heard("Feedback noted.");
    expect(await stepTitled(project, "Get stakeholder approval")).toMatchObject(
      { finished: false },
    );
    expect(await stepTitled(project, "Build the app")).toMatchObject({
      needs: expect.arrayContaining([WAITS]),
    });
    // Starting the build opens sign-off again instead of starting it.
    await project.say("build it");
    const again = await project.question();
    expect(again.asked).toMatchObject({ plugin: owner, action: "sign-off" });
    expect(await project.actionsRun()).toEqual([]);
    await record(project, round, "approve");
    const approved = await project.answer(again.signalName, {
      output: decidedBy(round, "approve"),
    });
    expect(approved.status).toBe(200);
    await project.heard("Signed off.");
    expect(await stepTitled(project, "Get stakeholder approval")).toMatchObject(
      { state: "done", finished: true },
    );
    expect((await stepTitled(project, "Build the app")).needs).toBeUndefined();
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);
