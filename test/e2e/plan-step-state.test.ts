import { afterAll, beforeAll, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { findOrVersionArtifact, type ArtifactDb } from "@corbits/artifacts";
import { sql } from "drizzle-orm";
import { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { PlanView } from "@corbits-builder/schemas/plan";
import { PANEL_FOLDER } from "./support/panel-plugin.ts";

const { startInProcessHub } = await import("./support/in-process-hub.ts");
const { execute, ok, openProject, results, say, turn, user } =
  await import("./support/scripted-project.ts");

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(async () => {
  await hub?.close();
  await rm(PANEL_FOLDER, { recursive: true, force: true });
});

async function seedReviewPlan() {
  const { projectId, person, path } = await hub.seedProject("Plan");
  await hub.call("PUT", `${path}/plan`, {
    steps: [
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
    ],
  });
  return {
    // The run ended stopped unless it is still running.
    async run(step: string | null, running = false) {
      const run = await hub.seedRun(person, "writer", running);
      await hub.db.execute(
        sql`insert into sb_run_action (run_id, tenant_id, project_id, plugin, action, plan_step) values (${run.id}, ${person.tenantId}, ${projectId}, 'writer', 'review', ${step})`,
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
  const finished = async (step: string | null) => {
    const run = await project.run(step);
    await hub.db.execute(
      sql`update workflow_run set status = 'completed', cancellation_reason = null where id = ${run.id}`,
    );
  };
  await finished("review");
  expect(await project.state()).toBe("done");
  for (let each = 0; each < 11; each++) await finished(null);
  expect(await project.state()).toBe("done");
});

test("a step is at work while one of its runs is, though runs started after it were stopped", async () => {
  const project = await seedReviewPlan();
  const working = await project.run("review", true);
  await project.run("review");
  await project.run("review");
  expect(await project.state()).toBe("running");
  await hub.db.execute(
    sql`update workflow_run set status = 'cancelled', cancellation_reason = 'stopped', ended_at = now() where id = ${working.id}`,
  );
  expect(await project.state()).toBe("failed");
});

test("a step is done once one of its runs completes, though runs started after it were stopped", async () => {
  const project = await seedReviewPlan();
  const working = await project.run("review", true);
  await project.run("review");
  await project.run("review");
  await hub.db.execute(
    sql`update workflow_run set status = 'completed', ended_at = now() where id = ${working.id}`,
  );
  expect(await project.state()).toBe("done");
});

test("a step is done when the run that outlasted its stopped newest run is not the newest that completed", async () => {
  const project = await seedReviewPlan();
  const first = await project.run("review");
  const second = await project.run("review");
  const newest = await project.run("review");
  await hub.db.execute(
    sql`update workflow_run set status = 'completed', cancellation_reason = null, created_at = now() - interval '10 minutes', ended_at = now() - interval '5 minutes' where id = ${first.id}`,
  );
  await hub.db.execute(
    sql`update workflow_run set status = 'completed', cancellation_reason = null, created_at = now() - interval '9 minutes', ended_at = now() - interval '8 minutes' where id = ${second.id}`,
  );
  await hub.db.execute(
    sql`update workflow_run set created_at = now() - interval '7 minutes', ended_at = now() - interval '6 minutes' where id = ${newest.id}`,
  );
  expect(await project.state()).toBe("done");
});

test("a filing step waits in needs_you until approved, keeps pre-approval rewrites on that step, and re-gates when a later step rewrites it", async () => {
  if (!(hub.db instanceof PostgresJsDatabase))
    throw new Error("expected postgres-js db");
  const artifactDb: ArtifactDb = hub.db;
  const { projectId, person, path } = await hub.seedProject("Step Approval");
  await hub.call("PUT", `${path}/plan`, {
    steps: [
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
    ],
  });

  const completeStepRun = async (step: string | null) => {
    const run = await hub.seedRun(person, "writer", false);
    await hub.db.execute(
      sql`update workflow_run set status = 'completed', cancellation_reason = null, ended_at = now() where id = ${run.id}`,
    );
    await hub.db.execute(
      sql`insert into sb_run_action (run_id, tenant_id, project_id, plugin, action, plan_step) values (${run.id}, ${person.tenantId}, ${projectId}, 'writer', 'write-requirements', ${step})`,
    );
    return run;
  };
  const writeReq = (principalId: string, body: string) =>
    findOrVersionArtifact(artifactDb, {
      scope: { tenantId: person.tenantId, principalId },
      ownerPrincipalId: principalId,
      kind: "product_requirements",
      title: "Requirements",
      content: `## In short\n- ${body}\n\n## Detail\n${body}`,
      source: { origin: "agent" },
    });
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
  const run1 = await completeStepRun("req-1");
  const v1 = await writeReq(run1.principalId, "Initial draft");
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
  const unplannedPre = await completeStepRun(null);
  await writeReq(unplannedPre.principalId, "Tweaked before approval");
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
    `${path}/artifacts/${v1.artifact.id}/approval`,
    { version: 2 },
  );
  expect(approveV2.status).toBe(200);
  expect(await planStates()).toEqual({
    "req-1": "done",
    design: "not_started",
  });
  expect((await listArtifacts()).awaitingApproval).toEqual([]);

  // Small unplanned rewrite after approval keeps req-1 done and awaitingApproval empty.
  const unplannedPost = await completeStepRun(null);
  await writeReq(unplannedPost.principalId, "Small typo fix");
  expect(await planStates()).toEqual({
    "req-1": "done",
    design: "not_started",
  });
  expect((await listArtifacts()).awaitingApproval).toEqual([]);

  // A later plan step rewrites product_requirements: re-opens the gate on req-2 only.
  await hub.call("PUT", `${path}/plan`, {
    steps: [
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
    ],
  });
  const run2 = await completeStepRun("req-2");
  await writeReq(run2.principalId, "Major scope revision");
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
    `${path}/artifacts/${v1.artifact.id}/approval`,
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
    await project.call("PUT", `${path}/plan`, {
      steps: [step("sign"), step("note")],
    });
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
      expect((await project.answer(asked.signalName, { output })).status).toBe(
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
          turn(results(ok("c_skip", "execute")), say("Skipped the sign-off.")),
          turn(user("declined the plan step"), say("Left it out.")),
          turn(user("restored the plan step"), say("Put it back.")),
        ],
      },
    },
  });
  try {
    const { path } = project;
    await project.heard("Tell me when to start.");
    await project.call("PUT", `${path}/plan`, {
      steps: [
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
      ],
    });
    const stateOf = async (id: string) =>
      PlanView.assert(
        (await project.call("GET", `${path}/plan`)).body,
      ).steps.find((each) => each.id === id)?.state;
    expect(await stateOf("note")).toBe("waiting");

    await project.say("skip");
    const asked = await project.question();
    expect(
      (
        await project.answer(asked.signalName, {
          output: { verdict: "skip" },
        })
      ).status,
    ).toBe(200);
    await project.heard("Skipped the sign-off.");
    await project.heard("Left it out.");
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
          turn(results(ok("c_pass", "execute")), say("Passed on it.")),
          turn(user("declined the plan step"), say("Left it out.")),
        ],
      },
    },
  });
  try {
    const { path } = project;
    await project.heard("Tell me when to start.");
    await project.call("PUT", `${path}/plan`, {
      steps: [step("first"), step("second")],
    });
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
        await project.answer(asked.signalName, {
          output: { verdict: "pass" },
        })
      ).status,
    ).toBe(200);
    await project.heard("Passed on it.");
    await project.heard("Left it out.");
    expect(await states()).toEqual(["first: skipped", "second: not_started"]);
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("PUT /plan validates approval.of kinds and keeps the last valid plan", async () => {
  const { path } = await hub.seedProject("Approval Kind Validation");
  const step = (of: string[]) => ({
    id: "build",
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
  expect(
    (
      await hub.call("PUT", `${path}/plan`, {
        steps: [step(["product_requirements", "design"])],
      })
    ).status,
  ).toBe(200);

  for (const invalid of ["product-requirements", "app"]) {
    await expect(
      hub.call("PUT", `${path}/plan`, { steps: [step([invalid])] }),
    ).rejects.toThrow(/HTTP 400.*invalid_plan/);
  }

  const plan = await hub.json<{
    steps: { id: string; approval?: { of: string[]; when: string } }[];
  }>(hub.call("GET", `${path}/plan`));
  expect(plan.steps).toHaveLength(1);
  expect(plan.steps[0]?.approval).toEqual({
    of: ["product_requirements", "design"],
    when: "required",
  });
});
