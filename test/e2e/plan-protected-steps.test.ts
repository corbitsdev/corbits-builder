import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { CATALOG } from "@corbits-builder/hub/plugins/catalog";
import { PlanWrite, type StoredPlan } from "@corbits-builder/schemas/plan";
import { startInProcessHub } from "./support/in-process-hub.ts";
import type { RunRecord } from "@corbits-builder/run-control";
import { runRecord } from "./support/runs.ts";

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

// What the hub's RunControl reports of the runs named, in place of what Core holds. No worker serves
// this hub, so Core never completes a run; a test that needs a completed run says so here.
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

afterAll(() => hub?.close());

const write = {
  id: "write",
  title: "Write the manual",
  plugin: "writer",
  action: "write",
  input: {},
  askFirst: false,
};
const review = {
  id: "review",
  title: "Review the manual",
  plugin: "writer",
  action: "review",
  input: {
    kind: "manual",
    instruction: "Check the manual reads well for a first-time reader.",
  },
  askFirst: false,
};
const extra = {
  id: "extra",
  title: "Write a second manual",
  plugin: "writer",
  action: "write",
  input: {},
  askFirst: false,
  optional: true,
};
const approved = {
  id: "approved",
  title: "Review the approved manual",
  plugin: "writer",
  action: "review",
  input: review.input,
  askFirst: false,
  approval: { of: ["manual"], when: "required" },
};
// The same step, saved afresh without its id.
const approval = {
  title: approved.title,
  plugin: approved.plugin,
  action: approved.action,
  input: approved.input,
  askFirst: false,
  approval: approved.approval,
};

// A project whose coordinator saved the plan, with its coordinator's save of a plan through the
// feature its plan tool calls.
async function planned(steps: object[]) {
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
  // A specialist's run for the step that has completed.
  const finished = async (step: string) => {
    const writer = await hub.seedRun(person, "writer", true);
    await hub.db.execute(
      sql`update run_action set plan_step = ${step} where run_id = ${writer.id}`,
    );
    reported.set(writer.id, {
      status: "completed",
      waiting: "idle",
      endedAt: new Date().toISOString(),
    });
  };
  const saves = (saved: readonly object[]) =>
    coordinator.savePlan(PlanWrite.assert({ steps: saved }).steps);
  await saves(steps);
  // The person's answer to a screen that cancels the step.
  const cancel = async (step: string) =>
    hub
      .features()
      .plans.cancelPlanSteps(
        { kind: "person", id: person.userId, tenantId: person.tenantId },
        projectId,
        [step],
        CATALOG,
      );
  return { path, finished, saves, cancel };
}

const storedIds = async (path: string) =>
  (await hub.json<StoredPlan>(hub.call("GET", `${path}/plan`))).steps.map(
    ({ id }) => id,
  );

const refused = (save: Promise<unknown>) =>
  expect(save).rejects.toMatchObject({ status: 409 });

test("the coordinator cannot remove or replace a step waiting for the person's approval", async () => {
  const { path, saves } = await planned([write, approved]);
  for (const steps of [[write], [], [write, approval]])
    await refused(saves(steps));
  expect(await storedIds(path)).toEqual(["write", "approved"]);
});

test("before any step has run, the coordinator can remove a required step", async () => {
  const { path, saves } = await planned([write, review]);
  await saves([write]);
  expect(await storedIds(path)).toEqual(["write"]);
});

test("once a plan is under way, the coordinator keeps its required unfinished steps", async () => {
  const { path, saves, finished } = await planned([write, review, extra]);
  await finished("write");

  await refused(saves([write, extra]));
  expect(await storedIds(path)).toEqual(["write", "review", "extra"]);

  await saves([write, review]);
  expect(await storedIds(path)).toEqual(["write", "review"]);
  await saves([write, review, extra]);
  expect(await storedIds(path)).toEqual(["write", "review", "extra"]);
});

test("the coordinator can remove a step the person cancelled, even one they asked to be consulted on", async () => {
  const { path, saves, cancel } = await planned([write, review]);
  await hub.call("POST", `${path}/plan/steps/review/ask-first`, {
    askFirst: true,
  });
  await cancel("review");
  await saves([write]);
  expect(await storedIds(path)).toEqual(["write"]);
});
