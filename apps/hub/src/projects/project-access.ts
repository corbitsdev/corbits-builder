import { and, eq, isNull } from "drizzle-orm";
import type { Actor as RunActor } from "@corbits-builder/run-control";
import type { Role } from "@corbits-builder/plugin";
import { tenantChainIds } from "../access/index.ts";
import type { Database } from "../db/index.ts";
import { project, projectCoordinator, runAction } from "../db/schema.ts";
import { actorKey, type Actor } from "../lib/actor.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { RequestError } from "../http/errors.ts";
import type { HubServices } from "../services.ts";

export type ProjectAction = "read" | "write" | "manage";

/** A run of the project acting through its own tool call: the coordinator, or a specialist started for an action. */
export type CallingRun = {
  readonly runId: string;
  readonly coordinator: boolean;
  readonly plugin?: string;
  readonly action?: string;
  readonly role?: Role;
  readonly record?: unknown;
};

/** What a caller may do in one project, and the project's own tenant, which scopes its documents. */
export type ProjectGrant = {
  readonly projectId: string;
  readonly tenantId: string;
  readonly status: string;
  readonly caller: Actor;
  readonly run?: CallingRun;
  /** The caller as RunControl acts for it, scoped to this project. */
  runActor(): Promise<RunActor>;
  may(action: ProjectAction): Promise<boolean>;
  mayWrite(kind: string): Promise<boolean>;
};

// The kind a specialist's finished work is filed as: a designer files its concept's option.
const roleFiles = (role: Role | undefined, kind: string) => {
  if (role === undefined) return false;
  if (role.designs === true) return kind === "design_option";
  if (role.files !== undefined) return kind === role.files;
  return role.filesDocuments === true;
};

type AccessServices = Pick<HubServices, "db" | "access">;

/**
 * Resolves the caller's standing in a project. A person is checked against the project's grants and
 * must name a tenant on the project's chain; a run is the project's coordinator or one of the runs it
 * started there, and may do what its role declares.
 */
export function createProjectAccess(services: AccessServices) {
  const { db, access } = services;

  async function projectRow(projectId: string) {
    const [row] = await db.db
      .select({ tenantId: project.tenantId, status: project.status })
      .from(project)
      .where(eq(project.id, projectId));
    if (!row) throw new RequestError(404, "project_not_found");
    return row;
  }

  async function callingRun(
    database: Database,
    runId: string,
    projectId: string,
  ): Promise<CallingRun | undefined> {
    const [coordinator] = await database.db
      .select({ runId: projectCoordinator.runId })
      .from(projectCoordinator)
      .where(
        and(
          eq(projectCoordinator.runId, runId),
          eq(projectCoordinator.projectId, projectId),
          isNull(projectCoordinator.endedAt),
        ),
      );
    if (coordinator) return { runId, coordinator: true };
    const [started] = await database.db
      .select({
        plugin: runAction.plugin,
        action: runAction.action,
        role: runAction.role,
        record: runAction.record,
      })
      .from(runAction)
      .where(
        and(eq(runAction.runId, runId), eq(runAction.projectId, projectId)),
      );
    if (!started) return undefined;
    const role = CATALOG.role(started.role);
    return {
      runId,
      coordinator: false,
      plugin: started.plugin,
      action: started.action,
      ...(role === undefined ? {} : { role }),
      ...(started.record === null ? {} : { record: started.record }),
    };
  }

  return async function grant(
    caller: Actor,
    projectId: string,
  ): Promise<ProjectGrant> {
    const row = await projectRow(projectId);
    const base = {
      projectId,
      tenantId: row.tenantId,
      status: row.status,
      caller,
    };
    const actor = caller;
    if (actor.kind === "person") {
      const chain = await tenantChainIds(db.db, row.tenantId);
      if (!chain.includes(caller.tenantId))
        throw new RequestError(404, "project_not_found");
      const decided = new Map<ProjectAction, Promise<boolean>>();
      const may = (action: ProjectAction) => {
        let found = decided.get(action);
        if (!found) {
          found = access.authorizeProject(actor.id, projectId, action);
          decided.set(action, found);
        }
        return found;
      };
      return {
        ...base,
        runActor: () => access.actorFor(actor.id, caller.tenantId),
        may,
        mayWrite: () => may("write"),
      };
    }
    if (actor.kind === "run") {
      const run = await callingRun(db, actor.id, projectId);
      if (!run) throw new RequestError(403, "forbidden");
      return {
        ...base,
        run,
        runActor: async () =>
          access.actorForRun({
            runId: run.runId,
            labels: { project: projectId },
          }),
        may: async (action) => action === "read" || run.coordinator,
        mayWrite: async (kind) => run.coordinator || roleFiles(run.role, kind),
      };
    }
    // The hub's own work for a project, scoped to that project's runs.
    return {
      ...base,
      runActor: async () => ({
        principal: actorKey(actor),
        scope: { project: projectId },
      }),
      may: async () => true,
      mayWrite: async () => true,
    };
  };
}

export type ProjectAccess = ReturnType<typeof createProjectAccess>;

/** The grant, once it allows the action; a refusal otherwise. */
export async function authorized(
  grants: ProjectAccess,
  caller: Actor,
  projectId: string,
  action: ProjectAction,
) {
  const granted = await grants(caller, projectId);
  if (!(await granted.may(action))) throw new RequestError(403, "forbidden");
  return granted;
}
