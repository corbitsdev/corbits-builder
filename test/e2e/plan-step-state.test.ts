import { afterAll, beforeAll, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { sql } from "drizzle-orm";
import type { HubServices } from "@corbits-builder/hub/services";
import { PlanView, type PlanStepWrite } from "@corbits-builder/schemas/plan";
import type { HubFeatures } from "./support/hub.ts";
import { PANEL_FOLDER } from "./support/panel-plugin.ts";
import type { ScriptedProject } from "./support/scripted-project.ts";
import type { RunRecord } from "@corbits-builder/run-control";
import { runRecord } from "./support/runs.ts";

const { startInProcessHub } = await import("./support/in-process-hub.ts");
const { execute, ok, openProject, results, say, turn, user } =
  await import("./support/scripted-project.ts");

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

// What the hub's RunControl reports of the runs named, in place of what Core holds. No worker serves
// this hub, so Core never completes a run, and a run's start and end are the times it was seeded at;
// a test that needs other outcomes says so here.
const reported = new Map<string, Partial<RunRecord>>();

beforeAll(async () => {
  hub = await startInProcessHub();
  const { runs } = hub.services;
  const { status, list } = runs;
  const shown = (record: RunRecord): RunRecord => ({
    ...record,
    ...reported.get(record.runId),
  });
  runs.status = async (actor, runId) => shown(await status(actor, runId));
  runs.list = async (actor, query) => {
    const page = await list(actor, query);
    return { ...page, runs: page.runs.map(shown) };
  };
}, 120_000);

afterAll(async () => {
  await hub?.close();
  await rm(PANEL_FOLDER, { recursive: true, force: true });
});

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

// The run ends with the outcome given, at the time given or now.
function ends(
  runId: string,
  status: "completed" | "cancelled",
  times: { startedAt?: string; endedAt?: string } = {},
) {
  reported.set(runId, {
    status,
    waiting: "idle",
    endedAt: times.endedAt ?? new Date().toISOString(),
    ...(times.startedAt === undefined ? {} : { startedAt: times.startedAt }),
    ...(status === "cancelled" ? { cancelReason: "stopped" } : {}),
  });
}

/** The project's coordinator saving a plan through the feature its plan tool calls. */
async function planTool(
  hub: { features: () => HubFeatures },
  services: Pick<HubServices, "runs" | "access">,
  project: { projectId: string; runId: string },
) {
  const { projectId, runId } = project;
  const record = await runRecord(services.runs, projectId, runId);
  const run = {
    runId,
    directorRef: record.directorRef,
    labels: record.labels,
    ...(record.principal === undefined ? {} : { principal: record.principal }),
  };
  const coordinator = hub
    .features()
    .worker.host.projects.coordinatorProject(
      { run, actor: services.access.actorForRun(run), projectId },
      `call-${crypto.randomUUID()}`,
    );
  // The steps go as the model wrote them; the save checks them.
  return (steps: readonly object[]) =>
    coordinator.savePlan(steps as readonly PlanStepWrite[]);
}

// The coordinator of a scripted project saving a plan through the feature its plan tool calls.
const scriptedPlan = async (
  project: ScriptedProject,
  steps: readonly object[],
) =>
  (
    await planTool(project.hub, project.hub.services(), {
      projectId: project.projectId,
      runId: project.coordinatorRunId(),
    })
  )(steps);

// A project of the in-process hub, with its coordinator's plan tool.
async function plannedProject(title: string) {
  const seeded = await hub.seedProject(title);
  const { runId } = await hub.seedCoordinator(seeded);
  const savePlan = await planTool(hub, hub.services, {
    projectId: seeded.projectId,
    runId,
  });
  return { ...seeded, savePlan };
}

async function seedReviewPlan() {
  const { projectId, person, path, savePlan } = await plannedProject("Plan");
  await savePlan([
    {
      id: "review",
      title: "Review the manual",
      plugin: "writer",
      action: "review",
      input: {
        kind: "manual",
        instruction: "Check the manual reads well for a first-time reader.",
      },
      askFirst: false,
    },
  ]);
  return {
    projectId,
    // A writer run for the step, still running.
    async run(step: string | null) {
      const run = await hub.seedRun(person, "writer", true);
      await hub.db.execute(
        sql`update run_action set action = 'review', plan_step = ${step} where run_id = ${run.id}`,
      );
      return run;
    },
    async state() {
      const plan = await hub.json<{ steps: { state: string }[] }>(
        hub.call("GET", `${path}/plan`),
      );
      return plan.steps[0]?.state;
    },
  };
}

test("a finished step stays done however many runs end after it", async () => {
  const project = await seedReviewPlan();
  const finished = async (step: string | null) =>
    ends((await project.run(step)).id, "completed");
  await finished("review");
  expect(await project.state()).toBe("done");
  for (let each = 0; each < 11; each++) await finished(null);
  expect(await project.state()).toBe("done");
});

test("a step is at work while one of its runs is, though runs started after it were stopped", async () => {
  const project = await seedReviewPlan();
  const working = await project.run("review");
  ends((await project.run("review")).id, "cancelled");
  ends((await project.run("review")).id, "cancelled");
  expect(await project.state()).toBe("running");
  ends(working.id, "cancelled");
  expect(await project.state()).toBe("failed");
});

test("a step is done once one of its runs completes, though runs started after it were stopped", async () => {
  const project = await seedReviewPlan();
  const working = await project.run("review");
  ends((await project.run("review")).id, "cancelled");
  ends((await project.run("review")).id, "cancelled");
  ends(working.id, "completed");
  expect(await project.state()).toBe("done");
});

test("a step is done when the run that outlasted its stopped newest run is not the newest that completed", async () => {
  const project = await seedReviewPlan();
  const first = await project.run("review");
  const second = await project.run("review");
  const newest = await project.run("review");
  ends(first.id, "completed", {
    startedAt: minutesAgo(10),
    endedAt: minutesAgo(5),
  });
  ends(second.id, "completed", {
    startedAt: minutesAgo(9),
    endedAt: minutesAgo(8),
  });
  ends(newest.id, "cancelled", {
    startedAt: minutesAgo(7),
    endedAt: minutesAgo(6),
  });
  for (const [run, minutes] of [
    [first, 10],
    [second, 9],
    [newest, 7],
  ] as const)
    await hub.db.execute(
      sql`update run_action set created_at = now() - make_interval(mins => ${minutes}) where run_id = ${run.id}`,
    );
  expect(await project.state()).toBe("done");
});

test("a filing step waits in needs_you until approved, keeps pre-approval rewrites on that step, and re-gates when a later step rewrites it", async () => {
  const { projectId, person, path, savePlan } =
    await plannedProject("Step Approval");
  await savePlan([
    {
      id: "req-1",
      title: "Write the requirements",
      plugin: "writer",
      action: "write-requirements",
      input: {},
      askFirst: false,
    },
    {
      id: "design",
      title: "Design the look",
      plugin: "designer",
      action: "mockup",
      input: {},
      askFirst: false,
      approval: { of: ["product_requirements"], when: "optional" },
    },
  ]);

  const { artifacts } = hub.features();
  // A writer run for the step, or for none, files the requirements as write_artifact files them,
  // then completes.
  const filedByRun = async (step: string | null, body: string) => {
    const run = await hub.seedRun(person, "writer", true);
    await hub.db.execute(
      sql`update run_action set action = 'write-requirements', plan_step = ${step} where run_id = ${run.id}`,
    );
    const { artifact } = await artifacts.write(
      { kind: "run", id: run.id, tenantId: person.tenantId },
      projectId,
      {
        kind: "product_requirements",
        title: "Requirements",
        content: `## In short\n- ${body}\n\n## Detail\n${body}`,
      },
    );
    ends(run.id, "completed");
    return artifact;
  };
  const planStates = async () => {
    const plan = await hub.json<{ steps: { id: string; state: string }[] }>(
      hub.call("GET", `${path}/plan`),
    );
    return Object.fromEntries(plan.steps.map(({ id, state }) => [id, state]));
  };
  const listArtifacts = () =>
    hub.json<{
      artifacts: {
        artifactId: string;
        kind: string;
        version: number;
        writtenFor?: { step: string; version: number; at: string };
      }[];
      awaitingApproval: string[];
    }>(hub.call("GET", `${path}/artifacts`));

  // Step req-1 files v1 and completes: req-1 waits on user approval.
  const v1 = await filedByRun("req-1", "Initial draft");
  expect(await planStates()).toEqual({
    "req-1": "needs_you",
    design: "waiting",
  });
  const listed1 = await listArtifacts();
  expect(listed1.awaitingApproval).toEqual(["product_requirements"]);
  const req1 = listed1.artifacts.find(
    (item) => item.kind === "product_requirements",
  );
  expect(req1?.writtenFor?.step).toBe("req-1");
  expect(req1?.writtenFor?.version).toBe(1);

  // Pre-approval unplanned rewrite files v2: stays on req-1 and awaitingApproval.
  await filedByRun(null, "Tweaked before approval");
  expect(await planStates()).toEqual({
    "req-1": "needs_you",
    design: "waiting",
  });
  const listed2 = await listArtifacts();
  expect(listed2.awaitingApproval).toEqual(["product_requirements"]);
  const req2 = listed2.artifacts.find(
    (item) => item.kind === "product_requirements",
  );
  expect(req2?.version).toBe(2);
  expect(req2?.writtenFor?.step).toBe("req-1");
  expect(req2?.writtenFor?.version).toBe(1);

  // Approving v2 marks req-1 done and unlocks design.
  const approveV2 = await hub.call(
    "POST",
    `${path}/artifacts/${v1.artifactId}/approval`,
    { version: 2 },
  );
  expect(approveV2.status).toBe(200);
  expect(await planStates()).toEqual({
    "req-1": "done",
    design: "not_started",
  });
  expect((await listArtifacts()).awaitingApproval).toEqual([]);

  // Small unplanned rewrite after approval keeps req-1 done and awaitingApproval empty.
  await filedByRun(null, "Small typo fix");
  expect(await planStates()).toEqual({
    "req-1": "done",
    design: "not_started",
  });
  expect((await listArtifacts()).awaitingApproval).toEqual([]);

  // A later plan step rewrites product_requirements: re-opens the gate on req-2 only.
  await savePlan([
    {
      id: "req-1",
      title: "Write the requirements",
      plugin: "writer",
      action: "write-requirements",
      input: {},
      askFirst: false,
    },
    {
      id: "req-2",
      title: "Revise the requirements",
      plugin: "writer",
      action: "write-requirements",
      input: {},
      askFirst: false,
    },
    {
      id: "design",
      title: "Design the look",
      plugin: "designer",
      action: "mockup",
      input: {},
      askFirst: false,
      approval: { of: ["product_requirements"], when: "optional" },
    },
  ]);
  await filedByRun("req-2", "Major scope revision");
  expect(await planStates()).toEqual({
    "req-1": "done",
    "req-2": "needs_you",
    design: "waiting",
  });
  const listed4 = await listArtifacts();
  expect(listed4.awaitingApproval).toEqual(["product_requirements"]);
  const req4 = listed4.artifacts.find(
    (item) => item.kind === "product_requirements",
  );
  expect(req4?.version).toBe(4);
  expect(req4?.writtenFor?.step).toBe("req-2");
  expect(req4?.writtenFor?.version).toBe(4);

  // Approving v4 marks req-2 done and unlocks design.
  const approveV4 = await hub.call(
    "POST",
    `${path}/artifacts/${v1.artifactId}/approval`,
    { version: 4 },
  );
  expect(approveV4.status).toBe(200);
  expect(await planStates()).toEqual({
    "req-1": "done",
    "req-2": "done",
    design: "not_started",
  });
  expect((await listArtifacts()).awaitingApproval).toEqual([]);
});

test("a screen's answer finishes its step only when the screen says it settles it, and always when the screen says nothing", async () => {
  const step = (id: string) => ({
    id,
    title: `Ask ${id}`,
    plugin: "panel",
    action: id,
    input: {},
    askFirst: false,
  });
  const project = await openProject({
    start: { idea: "Have my panel sign off the draft.", title: "Sign-off" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(user("panel"), say("Tell me when to start.")),
          turn(user("feedback"), execute("c_feedback", "panel", "sign", {})),
          turn(
            results(ok("c_feedback", "execute")),
            say("Noted the feedback."),
          ),
          turn(user("approve"), execute("c_approve", "panel", "sign", {})),
          turn(results(ok("c_approve", "execute")), say("Signed off.")),
          turn(user("note"), execute("c_note", "panel", "note", {})),
          turn(results(ok("c_note", "execute")), say("Took the note.")),
        ],
      },
    },
  });
  try {
    const { path } = project;
    await project.heard("Tell me when to start.");
    await scriptedPlan(project, [step("sign"), step("note")]);
    const stateOf = async (id: string) =>
      PlanView.assert(
        (await project.call("GET", `${path}/plan`)).body,
      ).steps.find((each) => each.id === id)?.state;
    const answer = async (
      said: string,
      heard: string,
      output: Record<string, string>,
    ) => {
      await project.say(said);
      const asked = await project.question();
      expect((await project.answer(asked.gateRef, { output })).status).toBe(
        200,
      );
      await project.heard(heard);
    };

    await answer("feedback", "Noted the feedback.", { verdict: "feedback" });
    expect(await stateOf("sign")).not.toBe("done");
    await answer("approve", "Signed off.", { verdict: "approve" });
    expect(await stateOf("sign")).toBe("done");
    await answer("note", "Took the note.", { note: "Read it slowly." });
    expect(await stateOf("note")).toBe("done");
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("a screen's answer that declines its optional step leaves it skipped and restorable, and releases the step after it", async () => {
  const project = await openProject({
    start: { idea: "Let my panel sign off the draft.", title: "Skip" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(user("panel"), say("Tell me when to start.")),
          turn(user("skip"), execute("c_skip", "panel", "sign", {})),
          // The answer's decline is told before the answer is given, so both reach the model at once.
          turn(user("declined the plan step"), say("Skipped the sign-off.")),
          turn(user("restored the plan step"), say("Put it back.")),
        ],
      },
    },
  });
  try {
    const { path } = project;
    await project.heard("Tell me when to start.");
    await scriptedPlan(project, [
      {
        id: "sign",
        title: "Ask sign",
        plugin: "panel",
        action: "sign",
        input: {},
        askFirst: false,
        optional: true,
      },
      {
        id: "note",
        title: "Ask note",
        plugin: "panel",
        action: "note",
        input: {},
        askFirst: false,
        after: "sign",
      },
    ]);
    const stateOf = async (id: string) =>
      PlanView.assert(
        (await project.call("GET", `${path}/plan`)).body,
      ).steps.find((each) => each.id === id)?.state;
    expect(await stateOf("note")).toBe("waiting");

    await project.say("skip");
    const asked = await project.question();
    expect(
      (
        await project.answer(asked.gateRef, {
          output: { verdict: "skip" },
        })
      ).status,
    ).toBe(200);
    await project.heard("Skipped the sign-off.");
    expect(await stateOf("sign")).toBe("skipped");
    expect(await stateOf("note")).not.toBe("waiting");

    expect(
      (await project.call("POST", `${path}/plan/steps/sign/undecline`)).status,
    ).toBe(200);
    await project.heard("Put it back.");
    expect(await stateOf("sign")).not.toBe("skipped");
    expect(await stateOf("note")).toBe("waiting");
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("a screen's answer that declines its step, from a screen that says nothing about settling, skips only that step", async () => {
  const step = (id: string) => ({
    id,
    title: `Ask ${id}`,
    plugin: "panel",
    action: "pass",
    input: {},
    askFirst: false,
    optional: true,
  });
  const project = await openProject({
    start: { idea: "Let my panel pass on the draft.", title: "Pass" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(user("panel"), say("Tell me when to start.")),
          turn(user("pass"), execute("c_pass", "panel", "pass", {})),
          // The answer's decline is told before the answer is given, so both reach the model at once.
          turn(user("declined the plan step"), say("Passed on it.")),
        ],
      },
    },
  });
  try {
    const { path } = project;
    await project.heard("Tell me when to start.");
    await scriptedPlan(project, [step("first"), step("second")]);
    const states = async () =>
      PlanView.assert(
        (await project.call("GET", `${path}/plan`)).body,
      ).steps.map(({ id, state }) => `${id}: ${state}`);
    expect(await states()).toEqual([
      "first: not_started",
      "second: not_started",
    ]);

    await project.say("pass");
    const asked = await project.question();
    expect(
      (
        await project.answer(asked.gateRef, {
          output: { verdict: "pass" },
        })
      ).status,
    ).toBe(200);
    await project.heard("Passed on it.");
    expect(await states()).toEqual(["first: skipped", "second: not_started"]);
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("the plan tool's save checks approval.of kinds and keeps the last valid plan", async () => {
  const { path, savePlan } = await plannedProject("Approval Kind Validation");
  const step = (of: string[]) => ({
    title: "Build the app",
    plugin: "coder",
    action: "build",
    input: {
      starter: "web-app",
      instruction:
        "Build the bakery order book from the approved requirements.",
    },
    askFirst: false,
    approval: { of, when: "required" },
  });
  await savePlan([step(["product_requirements", "design"])]);

  for (const invalid of ["product-requirements", "app"])
    await expect(savePlan([step([invalid])])).rejects.toMatchObject({
      status: 400,
      code: "invalid_plan",
    });

  const plan = await hub.json<{
    steps: { id: string; approval?: { of: string[]; when: string } }[];
  }>(hub.call("GET", `${path}/plan`));
  expect(plan.steps).toHaveLength(1);
  expect(plan.steps[0]?.approval).toEqual({
    of: ["product_requirements", "design"],
    when: "required",
  });
});
