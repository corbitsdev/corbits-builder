import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { project, tenant } from "../db/schema.ts";
import { projectAppRepository } from "./app-repository.ts";
import { createCoordinators } from "./coordinators.ts";
import { createProjectLifecycle, PROJECT_ARCHIVED } from "./lifecycle.ts";
import {
  memoryRunControl,
  runAccess,
  seedProject,
  testDatabase,
} from "./projects.testing.ts";
import { createProjectService } from "./service.ts";

const PG_TEST_URL = process.env["PG_TEST_URL"];

describe.skipIf(PG_TEST_URL === undefined)("project lifecycle", () => {
  let database: Database;
  let drop: () => Promise<void>;
  let dataDir: string;

  beforeAll(async () => {
    ({ database, drop } = await testDatabase(PG_TEST_URL!, "lifecycle"));
    dataDir = await mkdtemp(join(tmpdir(), "sb-lifecycle-"));
  });
  afterAll(async () => {
    await rm(dataDir, { recursive: true, force: true });
    await drop?.();
  });

  async function setup() {
    const seeded = await seedProject(database);
    const core = memoryRunControl();
    const removed: string[] = [];
    const allowed = { manage: true };
    const access = {
      ...runAccess,
      actorFor: async (userId: string, _tenantId: string) => ({
        principal: userId,
        scope: { workspace: seeded.workspaceId, project: seeded.projectId },
      }),
      authorizeProject: async (
        _userId: string,
        _projectId: string,
        action: "read" | "write" | "manage",
      ) => action !== "manage" || allowed.manage,
    };
    const coordinators = createCoordinators({
      db: database,
      runs: core.control,
      access,
      resumeHistory: (entries) => entries,
      hint: async (_projectId, content) => content,
      chooseModel: async () => undefined,
    });
    const lifecycle = createProjectLifecycle({
      db: database,
      runs: core.control,
      dataDir,
      access,
      coordinators,
      workspaces: {
        remove: async (projectId: string) => {
          removed.push(projectId);
        },
      },
      service: createProjectService({
        db: database,
        access,
        coordinators,
        codeRoles: [],
      }),
    });
    const caller = {
      kind: "person" as const,
      id: "u1",
      tenantId: seeded.workspaceId,
    };
    const actor = await access.actorFor("u1", seeded.tenantId);
    return {
      ...seeded,
      core,
      coordinators,
      lifecycle,
      caller,
      actor,
      removed,
      allowed,
    };
  }

  test("archiving ends every run of the project and frees its disk; restoring gives it a fresh coordinator", async () => {
    const {
      projectId,
      workspaceId,
      core,
      coordinators,
      lifecycle,
      caller,
      actor,
      removed,
    } = await setup();
    const labels = { workspace: workspaceId, project: projectId };
    const coordinator = await coordinators.ensure(actor, projectId, "Build");
    core.put({
      runId: "child",
      parentRunId: coordinator.runId,
      labels,
    });
    core.put({ runId: "done", status: "completed", labels });

    expect(await lifecycle.archive(caller, projectId)).toMatchObject({
      ok: true,
      status: "archived",
    });
    expect(core.cancelled.map((entry) => entry.reason)).toEqual([
      PROJECT_ARCHIVED,
      PROJECT_ARCHIVED,
    ]);
    expect(core.cancelled.map((entry) => entry.runId).sort()).toEqual(
      [coordinator.runId, "child"].sort(),
    );
    expect(await coordinators.active(projectId)).toBeUndefined();
    expect(removed).toEqual([projectId]);
    await expect(coordinators.ensure(actor, projectId)).rejects.toMatchObject({
      status: 409,
      code: "project_archived",
    });

    await lifecycle.restore(caller, projectId);
    const fresh = await coordinators.active(projectId);
    expect(fresh?.runId).toBeDefined();
    expect(fresh?.runId).not.toBe(coordinator.runId);
    expect(core.runs.has(fresh!.runId)).toBe(false);
  });

  test("deleting erases the project's runs, its tenant and its saved app", async () => {
    const {
      projectId,
      tenantId,
      core,
      coordinators,
      lifecycle,
      caller,
      actor,
    } = await setup();
    await coordinators.ensure(actor, projectId, "Build");
    const repository = await projectAppRepository(dataDir, projectId);
    await repository.commit(
      new Map([["package.json", new TextEncoder().encode("{}")]]),
      "Start",
      { name: "Builder", email: "builder@localhost" },
    );

    expect(await lifecycle.remove(caller, projectId)).toEqual({
      ok: true,
      projectId,
    });
    expect(core.erased).toHaveLength(1);
    expect(core.runs.size).toBe(0);
    expect(
      await database.db.select().from(project).where(eq(project.id, projectId)),
    ).toEqual([]);
    expect(
      await database.db.select().from(tenant).where(eq(tenant.id, tenantId)),
    ).toEqual([]);
    await expect(
      stat(join(dataDir, "app-repositories", `${projectId}.git`)),
    ).rejects.toThrow();
  });

  test("deleting needs manage authority on the project", async () => {
    const { projectId, core, lifecycle, caller, allowed } = await setup();
    allowed.manage = false;
    await expect(lifecycle.remove(caller, projectId)).rejects.toMatchObject({
      status: 403,
    });
    expect(core.erased).toEqual([]);
  });
});
