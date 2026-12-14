import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { project, runAction } from "../db/schema.ts";
import type { AdmitRequest } from "../services.ts";
import { SlotBusy, childRunId, createDelegation } from "./delegation.ts";
import {
  memoryRunControl,
  runAccess,
  seedProject,
  testDatabase,
} from "./projects.testing.ts";

const PG_TEST_URL = process.env["PG_TEST_URL"];

describe.skipIf(PG_TEST_URL === undefined)("delegation", () => {
  let database: Database;
  let drop: () => Promise<void>;

  beforeAll(async () => {
    ({ database, drop } = await testDatabase(PG_TEST_URL!, "delegation"));
  });
  afterAll(() => drop?.());

  async function setup(now = () => Date.now()) {
    const seeded = await seedProject(database);
    const core = memoryRunControl();
    const delegation = createDelegation({
      db: database,
      runs: core.control,
      access: runAccess,
      resumeHistory: (entries) => entries.map((entry) => ({ carried: entry })),
      specialistRef: (plugin, agent) => `specialist/${plugin}/${agent}`,
      now,
    });
    // Each project's coordinator is its own run, so child ids never meet across projects.
    const parent = `c-${seeded.projectId}`;
    const request = (over: Partial<AdmitRequest> = {}): AdmitRequest => ({
      parentRunId: parent,
      callId: "call-1",
      projectId: seeded.projectId,
      plugin: "code",
      action: "build",
      agent: "coder",
      role: "coder",
      slot: "coder",
      assignment: "Build it",
      resume: false,
      ...over,
    });
    // The worker's layer starts the admitted spawn as the coordinator's child.
    const spawn = (admitted: { childRunId: string }, over = {}) =>
      core.put({
        runId: admitted.childRunId,
        parentRunId: parent,
        labels: { project: seeded.projectId },
        ...over,
      });
    return { ...seeded, core, delegation, request, spawn, parent };
  }

  test("an admitted start is recorded under the id its call and slot name, and a retry answers the same spawn", async () => {
    const { projectId, delegation, request, parent } = await setup();
    const first = await delegation.admit(
      request({ kept: { values: { "stack.starter": "web-app" } } }),
    );
    expect(first).toEqual({
      childRunId: childRunId(parent, "call-1", "coder"),
      ref: "specialist/code/coder",
      content: "Build it",
      plugin: "code",
      action: "build",
    });
    expect(await delegation.admit(request())).toEqual(first);
    const rows = await database.db
      .select()
      .from(runAction)
      .where(eq(runAction.projectId, projectId));
    expect(rows.map((row) => row.runId)).toEqual([first.childRunId]);
    const [saved] = await database.db
      .select({ values: project.values })
      .from(project)
      .where(eq(project.id, projectId));
    expect(saved?.values).toMatchObject({ "stack.starter": "web-app" });
    expect(await delegation.actionOf(first.childRunId)).toMatchObject({
      role: "coder",
      slot: "coder",
      parentRunId: parent,
    });
  });

  test("a slot whose run is at work refuses another call, and frees once that run ends", async () => {
    const { delegation, request, spawn, core } = await setup();
    const first = await delegation.admit(request());
    spawn(first, { waiting: "approval" });
    const refused = await delegation
      .admit(request({ callId: "call-2" }))
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(SlotBusy);
    expect((refused as SlotBusy).live).toEqual({
      runId: first.childRunId,
      role: "coder",
      state: "approval",
    });
    // Another slot is free meanwhile.
    await delegation.admit(
      request({ callId: "call-2", slot: "writer", role: "writer" }),
    );

    core.runs.get(first.childRunId)!.status = "completed";
    const next = await delegation.admit(request({ callId: "call-3" }));
    expect(next.childRunId).not.toBe(first.childRunId);
  });

  test("a start Core has not heard of holds its slot only for the grace period", async () => {
    let clock = Date.now();
    const { delegation, request } = await setup(() => clock);
    await delegation.admit(request());
    const refused = await delegation
      .admit(request({ callId: "call-2" }))
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(SlotBusy);
    expect((refused as SlotBusy).live).toBeUndefined();

    clock += 61_000;
    await delegation.admit(request({ callId: "call-2" }));
  });

  test("admits for one slot at once start one run", async () => {
    const { projectId, delegation, request } = await setup();
    const outcomes = await Promise.allSettled(
      ["a", "b", "c", "d"].map((callId) =>
        delegation.admit(request({ callId })),
      ),
    );
    expect(
      outcomes.filter((outcome) => outcome.status === "fulfilled"),
    ).toHaveLength(1);
    const rows = await database.db
      .select()
      .from(runAction)
      .where(eq(runAction.projectId, projectId));
    expect(rows).toHaveLength(1);
  });

  test("design concepts each hold a slot of their own and are recorded on their runs", async () => {
    const { projectId, delegation, request, spawn } = await setup();
    const concept = (label: string, callId = "call-1") =>
      request({
        callId,
        agent: "designer",
        role: "designer",
        slot: `designer-${label}`,
        concept: label,
      });
    const bold = await delegation.admit(concept("bold"));
    const calm = await delegation.admit(concept("calm"));
    expect(bold.concept).toBe("bold");
    spawn(bold);
    spawn(calm, { waiting: "idle" });
    const concepts = await database.db
      .select({ runId: runAction.runId, concept: runAction.concept })
      .from(runAction)
      .where(eq(runAction.projectId, projectId));
    expect(
      concepts.sort((a, b) =>
        String(a.concept).localeCompare(String(b.concept)),
      ),
    ).toEqual([
      { runId: bold.childRunId, concept: "bold" },
      { runId: calm.childRunId, concept: "calm" },
    ]);
    expect(
      (
        await delegation.working(
          { principal: "host", scope: { project: projectId } },
          projectId,
        )
      )
        .map((run) => [run.concept, run.state])
        .sort(),
    ).toEqual([
      ["bold", "working"],
      ["calm", "waiting"],
    ]);
    expect(await delegation.admit(concept("bold"))).toEqual(bold);
    expect(
      await delegation
        .admit(concept("bold", "call-2"))
        .catch((error: unknown) => error),
    ).toBeInstanceOf(SlotBusy);
  });

  test("a resumed start opens on the conversation of its agent's last completed run", async () => {
    const { delegation, request, spawn, core } = await setup();
    const first = await delegation.admit(request());
    spawn(first);
    core.runs.get(first.childRunId)!.status = "completed";
    const resumed = await delegation.admit(
      request({ callId: "call-2", resume: true }),
    );
    expect(resumed.conversation).toEqual([
      { carried: { role: "user", content: `turns of ${first.childRunId}` } },
    ]);
  });

  test("the project's runs join what Core knows, and only a live one can be stopped", async () => {
    const { projectId, delegation, request, spawn, core } = await setup();
    const actor = { principal: "host", scope: { project: projectId } };
    const pending = await delegation.admit(request());
    const failed = await delegation.admit(
      request({ callId: "call-2", slot: "writer", role: "writer" }),
    );
    spawn(failed, {
      status: "failed",
      failure: { code: "blocked", message: "needs a key" },
    });
    const listed = await delegation.runs(actor, projectId);
    expect(
      Object.fromEntries(
        listed.map((run) => [run.runId, [run.status, run.blocked]]),
      ),
    ).toEqual({
      [pending.childRunId]: ["not-started", false],
      [failed.childRunId]: ["failed", true],
    });

    await expect(
      delegation.stop(actor, projectId, failed.childRunId, "stop"),
    ).rejects.toMatchObject({ status: 409, code: "run_ended" });
    await expect(
      delegation.stop(actor, projectId, "r-unknown", "stop"),
    ).rejects.toMatchObject({ status: 404 });
    spawn(pending);
    await delegation.stop(actor, projectId, pending.childRunId, "stop");
    expect(core.cancelled).toEqual([
      { runId: pending.childRunId, reason: "stop" },
    ]);
  });
  test("concepts started by separate calls of one turn count each other against the ceiling", async () => {
    const { projectId, delegation, request } = await setup();
    const concept = (label: string) =>
      request({
        callId: `call-${label}`,
        role: "designer",
        agent: "designer",
        slot: `designer-${label}`,
        concept: label,
        conceptsAtMost: 2,
      });
    const outcomes = await Promise.allSettled(
      ["a", "b", "c"].map((label) => delegation.admit(concept(label))),
    );
    expect(outcomes.filter((each) => each.status === "fulfilled")).toHaveLength(
      2,
    );
    const [refused] = outcomes.flatMap((each) =>
      each.status === "rejected" ? [each.reason] : [],
    );
    expect(String(refused)).toContain("too_many_concepts");
    // None of them has reached Core yet, and each counts as at work.
    expect(
      await delegation.working(
        { principal: "host", scope: { project: projectId } },
        projectId,
      ),
    ).toHaveLength(2);
  });
});
