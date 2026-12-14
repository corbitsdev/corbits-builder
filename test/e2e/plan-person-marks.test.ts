import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { CATALOG } from "@corbits-builder/hub/plugins/catalog";
import { PlanWrite, type StoredPlan } from "@corbits-builder/schemas/plan";
import { startInProcessHub } from "./support/in-process-hub.ts";
import { runRecord } from "./support/runs.ts";

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(() => hub?.close());

const build = {
  id: "build",
  title: "Write the manual",
  plugin: "writer",
  action: "write",
  input: {},
  askFirst: false,
  optional: true,
};

// A project whose coordinator put the build step on its plan, with the coordinator's save of a plan
// through the feature its plan tool calls.
async function planned() {
  const seeded = await hub.seedProject("Plan");
  const { projectId, person, path } = seeded;
  const { runId } = await hub.seedCoordinator(seeded);
  const record = await runRecord(hub.services.runs, projectId, runId);
  const run = {
    runId,
    directorRef: record.directorRef,
    labels: record.labels,
    ...(record.principal === undefined ? {} : { principal: record.principal }),
  };
  const coordinator = hub.features().worker.host.projects.coordinatorProject(
    {
      run,
      actor: hub.services.access.actorForRun(run),
      projectId,
    },
    `call-${crypto.randomUUID()}`,
  );
  const saves = (steps: readonly object[]) =>
    coordinator.savePlan(PlanWrite.assert({ steps }).steps);
  await saves([build]);
  return {
    path,
    saves,
    // The person's answer to a screen that cancels the step.
    cancel: async () =>
      hub
        .features()
        .plans.cancelPlanSteps(
          { kind: "person", id: person.userId, tenantId: person.tenantId },
          projectId,
          ["build"],
          CATALOG,
        ),
    // A specialist's run for the build step that is still running.
    async working() {
      const writer = await hub.seedRun(person, "writer", true);
      await hub.db.execute(
        sql`update run_action set plan_step = 'build' where run_id = ${writer.id}`,
      );
    },
  };
}

const stored = async (path: string) =>
  (await hub.json<StoredPlan>(hub.call("GET", `${path}/plan`))).steps[0];

test("a coordinator's save keeps the person's ask me first and cannot drop the step it holds", async () => {
  const { path, saves } = await planned();
  await hub.call("POST", `${path}/plan/steps/build/ask-first`, {
    askFirst: true,
  });

  await saves([build]);
  expect(await stored(path)).toMatchObject({ id: "build", askFirst: true });
  await expect(saves([])).rejects.toMatchObject({ status: 409 });
});

test("a person's decline is never lost to a coordinator's save made at the same time", async () => {
  const { path, saves } = await planned();
  // The decline starts a little later each round, so that some round lands it between the save's
  // read of the plan and its write.
  const decline = async (delay: number) => {
    await Bun.sleep(delay);
    await hub.call("POST", `${path}/plan/steps/build/decline`);
  };
  for (let round = 0; round < 40; round++) {
    await Promise.all([decline(round % 20), saves([build])]);
    expect(await stored(path)).toHaveProperty("declined");
    await hub.call("POST", `${path}/plan/steps/build/undecline`);
  }
}, 120_000);

test("a step that is running cannot be declined", async () => {
  const { path, working } = await planned();
  await working();
  expect(await stored(path)).toMatchObject({ id: "build", state: "running" });

  await expect(
    hub.call("POST", `${path}/plan/steps/build/decline`),
  ).rejects.toThrow("HTTP 409");
  expect(await stored(path)).not.toHaveProperty("declined");
});

test("a cancelled step can no longer be declined or set to ask first", async () => {
  const { path, cancel } = await planned();
  await cancel();
  expect(await stored(path)).toMatchObject({ id: "build", state: "cancelled" });
  await expect(
    hub.call("POST", `${path}/plan/steps/build/decline`),
  ).rejects.toThrow("HTTP 409");
  await expect(
    hub.call("POST", `${path}/plan/steps/build/ask-first`, { askFirst: true }),
  ).rejects.toThrow("HTTP 409");
  expect(await stored(path)).not.toHaveProperty("declined");
});
