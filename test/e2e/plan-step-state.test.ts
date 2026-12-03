import { afterAll, beforeAll, expect, test } from "bun:test";
import { findOrVersionArtifact, type ArtifactDb } from "@corbits/artifacts";
import { sql } from "drizzle-orm";
import { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { startInProcessHub } from "./support/in-process-hub.ts";

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(() => hub?.close());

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
