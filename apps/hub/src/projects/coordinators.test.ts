import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { Actor } from "@corbits-builder/run-control";
import type { Database } from "../db/index.ts";
import { projectCoordinator } from "../db/schema.ts";
import { createCoordinators } from "./coordinators.ts";
import { RequestError } from "../http/errors.ts";
import {
  memoryRunControl,
  runAccess,
  seedProject,
  testDatabase,
} from "./projects.testing.ts";

const PG_TEST_URL = process.env["PG_TEST_URL"];

describe.skipIf(PG_TEST_URL === undefined)("coordinators", () => {
  let database: Database;
  let drop: () => Promise<void>;

  beforeAll(async () => {
    ({ database, drop } = await testDatabase(PG_TEST_URL!, "coordinators"));
  });
  afterAll(() => drop?.());

  async function setup(options: { rotateAtEvents?: number } = {}) {
    const seeded = await seedProject(database);
    const core = memoryRunControl();
    const chosen: string[] = [];
    const coordinators = createCoordinators({
      db: database,
      runs: core.control,
      access: runAccess,
      resumeHistory: (entries) => entries.map((entry) => ({ carried: entry })),
      hint: async (_projectId, content) => `${content} [hint]`,
      chooseModel: async (projectId) => {
        chosen.push(projectId);
      },
      ...options,
    });
    const actor: Actor = {
      principal: "u1",
      scope: { workspace: seeded.workspaceId, project: seeded.projectId },
    };
    return { ...seeded, core, coordinators, actor, chosen };
  }

  test("a project's coordinator is reserved without a turn, and its first message starts it", async () => {
    const { projectId, workspaceId, core, coordinators, actor, chosen } =
      await setup();
    const reserved = await coordinators.ensure(actor, projectId);
    expect(reserved.started).toBe(false);
    expect(core.runs.size).toBe(0);
    expect(chosen).toEqual([projectId]);
    expect(await coordinators.active(projectId)).toEqual({
      runId: reserved.runId,
    });
    expect(await coordinators.history(projectId)).toEqual([]);

    // A person's first message starts the reserved run, opening on the preferences.
    const first = await coordinators.message(actor, projectId, "Build a game");
    expect(first).toMatchObject({ runId: reserved.runId, started: true });
    const run = core.runs.get(reserved.runId)!;
    expect(run.directorRef).toBe("coordinator");
    expect(run.labels).toEqual({ workspace: workspaceId, project: projectId });
    expect(run.start.content).toContain("Build a game [hint]");
    expect(run.start.content).not.toBe("Build a game [hint]");
    expect(run.start.conversation).toBeUndefined();

    // Once it runs, more messages go to the same run, and only carry the hint.
    expect(
      await coordinators.message(actor, projectId, "and more"),
    ).toMatchObject({ runId: reserved.runId, started: false });
    expect(run.sent).toEqual(["and more [hint]"]);
    expect(
      (await coordinators.history(projectId)).map((row) => row.runId),
    ).toEqual([reserved.runId]);
  });

  test("ensures at once open one coordinator", async () => {
    const { projectId, coordinators, actor } = await setup();
    const answers = await Promise.all(
      [1, 2, 3].map(() => coordinators.ensure(actor, projectId)),
    );
    expect(new Set(answers.map((answer) => answer.runId)).size).toBe(1);
    const rows = await database.db
      .select()
      .from(projectCoordinator)
      .where(eq(projectCoordinator.projectId, projectId));
    expect(rows).toHaveLength(1);
  });

  test("a coordinator run that ended gives way to a successor on the earlier conversation", async () => {
    const { projectId, core, coordinators, actor } = await setup();
    const first = await coordinators.ensure(actor, projectId, "start");
    core.runs.get(first.runId)!.status = "failed";

    // A read without a message reserves the successor; the message starts it.
    const reserved = await coordinators.ensure(actor, projectId);
    expect(reserved.runId).not.toBe(first.runId);
    expect(reserved.started).toBe(false);
    const next = await coordinators.ensure(actor, projectId, "again");
    expect(next).toEqual({ runId: reserved.runId, started: true });
    expect(core.runs.get(next.runId)!.start.conversation).toEqual([
      { carried: { role: "user", content: `turns of ${first.runId}` } },
    ]);
    expect(
      (await coordinators.history(projectId)).map((row) => row.runId),
    ).toEqual([first.runId, next.runId]);
  });

  test("a resting coordinator past the rotation point is cancelled and succeeded on the next message, unless a child is at work", async () => {
    const { projectId, core, coordinators, actor } = await setup({
      rotateAtEvents: 100,
    });
    const first = await coordinators.ensure(actor, projectId, "start");
    const run = core.runs.get(first.runId)!;
    run.head = 150;
    run.waiting = "working";
    expect((await coordinators.ensure(actor, projectId, "busy")).runId).toBe(
      first.runId,
    );

    run.waiting = "idle";
    core.put({
      runId: "child",
      parentRunId: first.runId,
      labels: actor.scope,
    });
    expect((await coordinators.ensure(actor, projectId, "child")).runId).toBe(
      first.runId,
    );

    core.runs.get("child")!.status = "completed";
    // Without a message nothing rotates: the person has a run to write to.
    expect((await coordinators.ensure(actor, projectId)).runId).toBe(
      first.runId,
    );
    const next = await coordinators.ensure(actor, projectId, "rotate");
    expect(next.started).toBe(true);
    expect(next.runId).not.toBe(first.runId);
    expect(core.cancelled).toEqual([
      { runId: first.runId, reason: "coordinator_rotated" },
    ]);
    expect(core.runs.get(next.runId)!.start.conversation).toHaveLength(1);
  });

  test("an archived or unknown project has no coordinator to ensure", async () => {
    const { coordinators, actor } = await setup();
    const refused = await coordinators
      .ensure(actor, "p_missing")
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(RequestError);
    expect((refused as RequestError).status).toBe(404);
  });

  test("released, the open row closes and the next ensure reserves a fresh run", async () => {
    const { projectId, coordinators, actor } = await setup();
    const first = await coordinators.ensure(actor, projectId, "start");
    await coordinators.release(projectId);
    expect(await coordinators.active(projectId)).toBeUndefined();
    const next = await coordinators.ensure(actor, projectId);
    expect(next.runId).not.toBe(first.runId);
    expect(
      (await coordinators.history(projectId)).map((row) => row.runId),
    ).toEqual([first.runId]);
  });

  test("a released row whose run never started leaves nothing behind for history or a successor", async () => {
    const { projectId, core, coordinators, actor } = await setup();
    const used = await coordinators.ensure(actor, projectId, "start");
    await coordinators.release(projectId);
    await coordinators.ensure(actor, projectId);
    await coordinators.release(projectId);
    expect(
      (await coordinators.history(projectId)).map((row) => row.runId),
    ).toEqual([used.runId]);
    const next = await coordinators.ensure(actor, projectId, "again");
    expect(core.runs.get(next.runId)!.start.conversation).toEqual([
      { carried: { role: "user", content: `turns of ${used.runId}` } },
    ]);
  });
});
