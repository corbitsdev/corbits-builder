import { afterAll, beforeAll, expect, test } from "bun:test";
import { type } from "arktype";
import { sql } from "drizzle-orm";
import { CATALOG, catalogFor } from "@corbits-builder/hub/plugins/catalog";
import { PlanWrite } from "@corbits-builder/schemas/plan";
import { SettingsRecord } from "@corbits-builder/schemas/settings";
import type { HubFeatures } from "./support/hub.ts";
import { startInProcessHub, type Person } from "./support/in-process-hub.ts";
import {
  call,
  execute,
  fileAs,
  ok,
  openProject,
  plannedSteps,
  projectPerson,
  refused,
  results,
  say,
  stepTitled,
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
  },
  deck: { slides: [{ layout: "title", title: "Bakery orders" }] },
  pptxBase64: Buffer.from("pptx").toString("base64"),
  pdfBase64: Buffer.from("%PDF-1.4").toString("base64"),
};
const PRIYA = { name: "Priya Nair", persona: "Budget approver" };
const SHARED = {
  packageVersion: 1,
  reviewers: [PRIYA],
};
// The runs an admitted execute reports it started.
const StartedRuns = type("string.json.parse").to({
  runs: type({ runId: "string" }).array(),
});
// The plugin owning the start-round task, as the hub finds it.
const OWNER = CATALOG.tasks.find(
  ({ action }) => action === "start-round",
)?.plugin;
if (OWNER === undefined) throw new Error("No plugin owns start-round");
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

type CallJson = (
  method: "GET" | "POST",
  path: string,
  body?: object,
) => Promise<unknown>;

const hubJson: CallJson = (method, path, body) =>
  hub.json(hub.call(method, path, body));
const projectJson =
  (project: ScriptedProject): CallJson =>
  async (method, path, body) =>
    (await project.call(method, path, body)).body;

// Files the package version 1 a round shares, as the presenter would: made from release notes
// the person filed and approved earlier.
async function filePackage(
  target:
    | ScriptedProject
    | {
        features: () => HubFeatures;
        projectId: string;
        person: Person;
      },
) {
  const { features, projectId, person } =
    "hub" in target
      ? {
          features: target.hub.features,
          projectId: target.projectId,
          person: { tenantId: target.tenantId, userId: projectPerson(target) },
        }
      : target;
  const { artifacts } = features();
  const caller = {
    kind: "person",
    id: person.userId,
    tenantId: person.tenantId,
  } as const;
  const { artifact: notes } = await artifacts.write(caller, projectId, {
    kind: "release_notes",
    title: "Release notes",
    content: "# Bakery orders",
  });
  await artifacts.approveShown(
    caller,
    projectId,
    [{ artifactId: notes.artifactId, version: notes.version }],
    [`approved:${notes.kind}`],
  );
  const source = {
    artifactId: notes.artifactId,
    kind: notes.kind,
    title: "Release notes",
    version: notes.version,
    sha256: notes.sha256,
  };
  return artifacts.write(caller, projectId, {
    kind: "approval_package",
    title: "Approval package",
    content: JSON.stringify({
      ...PACKAGE,
      manifest: { ...PACKAGE.manifest, sources: [source] },
    }),
  });
}

// Files a design option as a designer run started for the concept files its submission.
// The design option's run, which fileOption records; the coordinator started nothing more.
const OPTION_FILED = ["designer mockup"];

async function fileOption(
  project: ScriptedProject,
  concept: string,
  files: Record<string, string>,
) {
  const runId = `r-${crypto.randomUUID().replaceAll("-", "")}`;
  await project.hub.db.execute(
    sql`insert into run_action (run_id, project_id, parent_run_id, plugin, action, agent, role, slot, concept) values (${runId}, ${project.projectId}, ${project.coordinatorRunId()}, 'designer', 'mockup', 'designer', 'designer', ${`designer-${concept}`}, ${concept})`,
  );
  const { artifacts } = project.hub.features();
  const { artifact } = await artifacts.write(
    { kind: "run", id: runId, tenantId: project.tenantId },
    project.projectId,
    {
      kind: "design_option",
      title: concept,
      content: JSON.stringify({ files }),
    },
  );
  return artifact;
}

// Saves the project's plan as the coordinator's plan tool saves it.
async function savePlan(project: ScriptedProject, plan: unknown) {
  const { artifacts, plans } = project.hub.features();
  const caller = {
    kind: "run",
    id: project.coordinatorRunId(),
    tenantId: project.tenantId,
  } as const;
  return plans.savePlan(
    caller,
    project.projectId,
    PlanWrite.assert(plan).steps,
    catalogFor(await artifacts.projectState(caller, project.projectId)),
  );
}

const ROUNDS_VALUE = "stakeholder-approvals.rounds";

type RoundReviewer = {
  id: string;
  name: string;
  persona: string;
  email?: string;
  goal?: string;
  decision?: {
    outcome: "approve" | "request_changes";
    note?: string;
    decidedAt: string;
  };
};

type Round = {
  id: string;
  packageVersion: number;
  status: "open" | "settled" | "changes_requested";
  createdAt: string;
  settledAt?: string;
  reviewers: RoundReviewer[];
};

const roundsIn = async (callJson: CallJson, path: string): Promise<Round[]> => {
  const body = (await callJson(
    "GET",
    `${path}/values?keys=${encodeURIComponent(ROUNDS_VALUE)}`,
  )) as { values?: Record<string, unknown> };
  return Array.isArray(body.values?.[ROUNDS_VALUE])
    ? (body.values[ROUNDS_VALUE] as Round[])
    : [];
};

const turnOff = async (callJson: CallJson, workspace: string) => {
  const settings = `/api/tenants/${workspace}/settings/tenant`;
  const saved = SettingsRecord.assert(await callJson("GET", settings)).fields
    .plugins?.[owner];
  await callJson("POST", `${settings}/save`, {
    command: "save_settings",
    idempotencyKey: crypto.randomUUID(),
    fields: {
      plugins: {
        [owner]: {
          value: { enabled: false },
          baseVersion: saved?.version ?? 0,
        },
      },
    },
  });
};

test("package zip download requires a session and serves personalized archives", async () => {
  const seeded = await hub.seedProject("Approval package zip");
  await filePackage({ features: hub.features, ...seeded });
  const url = `${seeded.path}/packages/1/zip?reviewerName=${encodeURIComponent(PRIYA.name)}&persona=${encodeURIComponent(PRIYA.persona)}`;
  await expect(hub.call("GET", url, undefined, {})).rejects.toThrow("HTTP 401");

  const response = await hub.call("GET", url);
  expect(response.headers.get("content-type")).toContain("zip");
  expect(response.headers.get("content-disposition")).toContain(
    "priya-nair-budget-approver.zip",
  );
});

test("with the plugin off, start-round is refused while existing rounds and package zips stay readable", async () => {
  const seeded = await hub.seedProject("Turned off");
  // The coordinator the round's start is reported to.
  await hub.seedCoordinator(seeded);
  await filePackage({ features: hub.features, ...seeded });
  await hub.call(
    "POST",
    `${seeded.path}/plugins/${owner}/actions/start-round`,
    {
      input: SHARED,
    },
  );
  const before = await roundsIn(hubJson, seeded.path);
  expect(before).toHaveLength(1);
  const [round] = before;
  if (round === undefined) throw new Error("No round was started");
  const [reviewer] = round.reviewers;
  if (reviewer === undefined) throw new Error("The round has no reviewer");
  await turnOff(hubJson, seeded.workspace);

  await expect(
    hub.call("POST", `${seeded.path}/plugins/${owner}/actions/start-round`, {
      input: SHARED,
    }),
  ).rejects.toThrow("plugin_turned_off");
  const off = await roundsIn(hubJson, seeded.path);
  expect(off.map(({ id }) => id)).toEqual([round.id]);
  const zip = await hub.call(
    "GET",
    `${seeded.path}/packages/1/zip?reviewerName=${encodeURIComponent(reviewer.name)}&persona=${encodeURIComponent(reviewer.persona)}`,
  );
  expect(zip.headers.get("content-type")).toContain("zip");
});

// Fails the next plan write that marks a step answered, once each time it is armed.
async function failNextMark(project: ScriptedProject) {
  const { db } = project.hub;
  await db.execute(sql.raw(FAIL_MARK));
  await db.execute(sql`select setval('e2e_fail_mark', 1, false)`);
}

// Starts the round as the sign-off screen does once the person picks the reviewers.
async function startRound(project: ScriptedProject): Promise<Round> {
  const reply = await project.call(
    "POST",
    `${project.path}/plugins/${owner}/actions/start-round`,
    { input: SHARED },
  );
  expect(reply.status).toBe(200);
  const rounds = await roundsIn(projectJson(project), project.path);
  const latest = rounds.at(-1);
  if (latest === undefined) throw new Error("start-round saved no round");
  return latest;
}

// The sign-off answer in which the person gave every reviewer of the round the one choice.
const decidedBy = (
  rounds: readonly Round[],
  round: Round,
  choice: "approve" | "feedback" | "skip",
  notes?: string,
) => {
  const decidedAt = new Date().toISOString();
  const reviewers = round.reviewers.map((reviewer) => ({
    reviewerId: reviewer.id,
    name: reviewer.name,
    persona: reviewer.persona,
    choice,
    ...(notes === undefined ? {} : { notes }),
  }));
  const updated = rounds.map((entry) => {
    if (entry.id !== round.id) return entry;
    const nextReviewers = entry.reviewers.map((reviewer) => {
      if (choice === "skip") return reviewer;
      return {
        ...reviewer,
        decision: {
          outcome:
            choice === "approve"
              ? ("approve" as const)
              : ("request_changes" as const),
          decidedAt,
          ...(notes !== undefined && notes !== "" ? { note: notes } : {}),
        },
      };
    });
    if (choice === "feedback") {
      return {
        ...entry,
        status: "changes_requested" as const,
        reviewers: nextReviewers,
      };
    }
    return {
      ...entry,
      status: "settled" as const,
      settledAt: decidedAt,
      reviewers: nextReviewers,
    };
  });
  return {
    roundId: round.id,
    packageVersion: round.packageVersion,
    reviewers,
    rounds: updated,
  };
};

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
    await filePackage(project);
    await savePlan(project, {
      steps: [step("sign-off", "sign-off", {})],
    });
    await turnOff(projectJson(project), project.hub.workspaceTenantId);
    await project.say("get sign-off");

    const held = await project.question();
    expect(held.asked).toMatchObject({
      plugin: "project",
      action: "plugin-off",
      input: { step: "sign-off", plugin: owner },
    });
    expect(await roundsIn(projectJson(project), project.path)).toHaveLength(0);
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
    await filePackage(project);
    await savePlan(project, {
      steps: [step("sign-off", "sign-off", {})],
    });
    await project.say("get sign-off");

    const signOff = await project.question();
    const round = await startRound(project);
    const rounds = await roundsIn(projectJson(project), project.path);
    const output = decidedBy(rounds, round, "skip");
    await failNextMark(project);
    expect((await project.answer(signOff.gateRef, { output })).status).toBe(
      500,
    );
    expect((await project.answer(signOff.gateRef, { output })).status).toBe(
      200,
    );
    expect(
      (await roundsIn(projectJson(project), project.path)).map(({ id }) => id),
    ).toEqual([round.id]);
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
    await filePackage(project);
    await project.say("get sign-off");
    const signOff = await project.question();
    expect(signOff.asked).toMatchObject({ action: "sign-off" });
    const round = await startRound(project);
    const rounds = await roundsIn(projectJson(project), project.path);
    const priya = round.reviewers[0];
    if (priya === undefined) throw new Error("No reviewer in the round");
    const notes = "Say where the Saturday staffing numbers come from.";
    const answered = await project.answer(signOff.gateRef, {
      output: decidedBy(rounds, round, "feedback", notes),
    });
    expect(answered.status).toBe(200);
    const [decided] = await roundsIn(projectJson(project), project.path);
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

const WAITS = "waits for: Get stakeholder approval";

// Files the requirements and build plan, so the build's own requirements hold.
async function fileBuildPlan(project: ScriptedProject) {
  await fileAs(project, "product_requirements", "# Bakery orders", "manual");
  return fileAs(project, "build_plan", "# Bakery orders", "manual");
}

// The person chooses a design and approves the build plan through the hub, so only the build's
// wait on sign-off is left. A design option is filed as a designer run files one.
async function approveBuild(project: ScriptedProject) {
  const plan = await fileBuildPlan(project);
  const option = await fileOption(project, "Warm counter", {
    "DESIGN.md": "# Warm counter",
    "designs/index.html": "<h1>Bakery orders</h1>",
  });
  const chosen = await project.call("POST", `${project.path}/design-choice`, {
    artifactId: option.artifactId,
    version: option.version,
  });
  expect(chosen.status).toBe(200);
  await project.heard("Design noted.");
  const approved = await project.call(
    "POST",
    `${project.path}/artifacts/${plan.artifactId}/approval`,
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

const SLEEPING_CODER = {
  role: "coder" as const,
  turns: [
    turn(
      user("bakery order book"),
      call("coder_wait", "run_shell", {
        command: "sleep 120",
        timeout: 180_000,
      }),
    ),
  ],
};

const BUILD_AND_STOP_TURNS = [
  turn(user("build now"), execute("c_build_now", "coder", "build", BUILD)),
  turn(
    results(ok("c_build_now", "execute", '"started":true')),
    say("Building."),
  ),
  // The notice that the coder this test stops has ended.
  turn(user(), say("The coder has stopped.")),
];

async function startAndStopBuild(project: ScriptedProject) {
  expect(await project.actionsRun()).toEqual(OPTION_FILED);
  await project.say("build now");
  await project.heard("Building.");
  expect(await project.actionsRun()).toEqual([...OPTION_FILED, "coder build"]);
  await project.until("the coder at work", async () =>
    project.asked("coder") === 1 ? true : undefined,
  );
  const [coder] = StartedRuns.assert(project.resultOf("c_build_now").text).runs;
  if (coder === undefined) throw new Error("The build started no run");
  await project.hub.client.stopRun(
    project.tenantId,
    project.projectId,
    coder.runId,
  );
  await project.heard("The coder has stopped.");
  await project.finish();
}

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
          // Skip's answer and the hub's note that it declined the step reach the coordinator in
          // one request: the answer's effects are applied before the run takes the answer.
          turn(user("declined the plan step"), say("Noted.")),
          ...BUILD_AND_STOP_TURNS,
        ],
      },
      coder: SLEEPING_CODER,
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
    expect(await project.actionsRun()).toEqual(OPTION_FILED);
    const signOff = await stepTitled(project, "Get stakeholder approval");

    const picked = await project.answer(first.gateRef, {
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
    const skipped = await project.answer(again.gateRef, {
      output: { chose: "skip", step: signOff.id },
    });
    expect(skipped.status).toBe(200);
    await project.heard("Noted.");
    expect(await stepTitled(project, "Get stakeholder approval")).toMatchObject(
      { state: "skipped", finished: true },
    );
    // With the design chosen and the build plan approved, nothing holds the build any more.
    expect((await stepTitled(project, "Build the app")).needs).toBeUndefined();
    await startAndStopBuild(project);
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
          ...BUILD_AND_STOP_TURNS,
        ],
      },
      coder: SLEEPING_CODER,
    },
  });
  try {
    await project.heard("Planned.");
    await approveBuild(project);
    await turnOff(projectJson(project), project.hub.workspaceTenantId);
    const signOff = await stepTitled(project, "Get stakeholder approval");

    await project.say("build it");
    const held = await project.question();
    expect(held.asked).toMatchObject({
      plugin: "project",
      action: "plugin-off",
      input: { step: signOff.id, plugin: owner },
    });
    const skipped = await project.answer(held.gateRef, {
      output: { chose: "skip" },
    });
    expect(skipped.status).toBe(200);
    await project.heard("Skipped.");
    expect(await stepTitled(project, "Get stakeholder approval")).toMatchObject(
      { state: "cancelled", finished: true },
    );
    await startAndStopBuild(project);
  } finally {
    await project.close();
  }
}, 600_000);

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
    await filePackage(project);
    await project.say("get sign-off");
    const signOff = await project.question();
    const round = await startRound(project);
    const rounds = await roundsIn(projectJson(project), project.path);
    expect(await stepTitled(project, "Build the app")).toMatchObject({
      state: "waiting",
      needs: expect.arrayContaining([WAITS]),
    });

    const feedback = await project.answer(signOff.gateRef, {
      output: decidedBy(rounds, round, "feedback"),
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
    expect(await project.actionsRun()).toEqual(OPTION_FILED);
    const afterFeedback = await roundsIn(projectJson(project), project.path);
    const approved = await project.answer(again.gateRef, {
      output: decidedBy(afterFeedback, round, "approve"),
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
