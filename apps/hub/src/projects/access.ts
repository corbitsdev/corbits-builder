// Who may do what to a project. A project is its own child tenant, so a person's grants on it are
// their access to that tenant, which counts only the project's own members.
import { and, eq, or } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import type { Actor as RunActor } from "@corbits-builder/run-control";
import {
  allows,
  enterTenant,
  resolveAccess,
  type AccessEnv,
  type TenantRow,
} from "../access/index.ts";
import type { DatabaseExecutor } from "../db/index.ts";
import { project, tenant } from "../db/schema.ts";
import { RequestError } from "../http/errors.ts";
import { HOST_PRINCIPAL } from "../lib/actor.ts";
import type { HubServices } from "../services.ts";
import { projectResource } from "./errors.ts";

/** Whether the person's grants in the project's tenant allow `action` on the project. */
export async function authorizeProject(
  db: DatabaseExecutor,
  userId: string,
  projectId: string,
  action: string,
): Promise<boolean> {
  const [row] = await db
    .select({ tenantId: project.tenantId })
    .from(project)
    .where(eq(project.id, projectId));
  if (!row) return false;
  const access = await resolveAccess(db, row.tenantId, userId);
  return (
    access.kind === "ok" &&
    allows(access.grants, projectResource(projectId), action)
  );
}

/**
 * Requests address a project under its workspace or under the project tenant itself; the caller
 * then acts in the project tenant, so every service scopes its reads to it. A project the person
 * is no member of, or an unknown one, leaves the tenant as resolved, and the services fail closed
 * on it.
 */
export function resolveProjectTenant(
  db: DatabaseExecutor,
): MiddlewareHandler<AccessEnv> {
  return async (c, next) => {
    const projectId = c.req.param("projectId");
    const routeTenant = c.get("tenant");
    const user = c.get("user");
    if (!projectId || !routeTenant || !user) return next();
    const [row] = await db
      .select({ tenantId: tenant.id })
      .from(project)
      .innerJoin(tenant, eq(tenant.id, project.tenantId))
      .where(
        and(
          eq(project.id, projectId),
          or(
            eq(tenant.id, routeTenant.id),
            eq(tenant.parentId, routeTenant.id),
          ),
        ),
      );
    if (!row || row.tenantId === routeTenant.id) return next();
    await enterTenant(db, c, row.tenantId);
    return next();
  };
}

/** The run labels every run of the tenant carries: its workspace, and its project when it is one. */
async function tenantLabels(
  db: DatabaseExecutor,
  row: TenantRow,
): Promise<Record<string, string>> {
  if (row.kind !== "project") return { workspace: row.id };
  const [owned] = await db
    .select({ id: project.id })
    .from(project)
    .where(eq(project.tenantId, row.id));
  if (!owned || row.parentId === null)
    throw new Error(`project tenant ${row.id} has no project`);
  return { workspace: row.parentId, project: owned.id };
}

/**
 * `HubServices.access`. A person's RunControl actor is scoped to the labels of the tenant their
 * route resolved, so Core refuses a run of another workspace or project even if a route forgot to.
 */
export function createAccessService(
  db: DatabaseExecutor,
): HubServices["access"] {
  return {
    async actorFor(userId, tenantId, options) {
      const access = await resolveAccess(db, tenantId, userId);
      if (access.kind !== "ok") throw new RequestError(403, "forbidden");
      return {
        principal: userId,
        scope: await tenantLabels(db, access.tenant),
        ...(options?.erase === true ? { erase: true as const } : {}),
      };
    },

    actorForRun(run): RunActor {
      const { workspace, project: projectId } = run.labels;
      if (projectId === undefined)
        throw new Error(`run ${run.runId} carries no project label`);
      return {
        principal: run.principal ?? HOST_PRINCIPAL,
        scope: {
          ...(workspace === undefined ? {} : { workspace }),
          project: projectId,
        },
      };
    },

    authorizeProject: (userId, projectId, action) =>
      authorizeProject(db, userId, projectId, action),
  };
}
