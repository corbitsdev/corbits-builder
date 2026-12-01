import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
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
