// What archiving, restoring and deleting a project does to its runs and its disk. The project row's
// own transition is the project service's; this is what follows from it.
import { rm } from "node:fs/promises";
import { eq, inArray } from "drizzle-orm";
import { artifact } from "@corbits-builder/artifact-store/schema";
import { credential } from "@corbits-builder/credential-vault/schema";
import { getLogger } from "@corbits-builder/log";
import type { RunControl } from "@corbits-builder/run-control";
import type { Database } from "../db/index.ts";
import {
  gateAnswer,
  modelProvider,
  project,
  serverKey,
  tenant,
  toolGrant,
} from "../db/schema.ts";
import { requestErrorMetadata } from "../request-error.ts";
import type { HubServices, WorkspaceHost } from "../services.ts";
import { appRepositoryPath } from "./app-repository.ts";
import type { Coordinators } from "./coordinators.ts";
import { RequestError } from "../http/errors.ts";
import { projectRecords } from "./project-runs.ts";
import type { ProjectCaller, ProjectService } from "./service.ts";

/** The cancel reason every run of an archived project ends with. */
export const PROJECT_ARCHIVED = "project_archived";

const log = getLogger(["corbits-builder", "hub", "projects"]);

export type LifecycleDeps = {
  readonly db: Database;
  readonly runs: RunControl;
  readonly dataDir: string;
  readonly access: Pick<HubServices["access"], "actorFor" | "authorizeProject">;
  readonly coordinators: Pick<Coordinators, "ensure" | "release">;
  readonly workspaces: Pick<WorkspaceHost, "remove">;
  readonly service: Pick<ProjectService, "lifecycle">;
};

export function createProjectLifecycle(deps: LifecycleDeps) {
  const { db, runs } = deps;

  async function tenantOf(projectId: string) {
    const [row] = await db.db
      .select({ tenantId: project.tenantId })
      .from(project)
      .where(eq(project.id, projectId));
    if (row === undefined) throw new RequestError(404, "project_not_found");
    return row.tenantId;
  }

  // Disk a project no longer needs: a restored project opens its workspaces again from its saved app.
  async function freeWorkspaces(projectId: string) {
    try {
      await deps.workspaces.remove(projectId);
    } catch (error) {
      log.warn("Removing the workspaces of project {projectId} failed", {
        projectId,
        ...requestErrorMetadata(error),
      });
    }
  }

  return {
    // An archived project holds no run: its coordinator and every specialist end, so none keeps a
    // worker or a sandbox, and the next coordinator starts afresh on restore.
    async archive(caller: ProjectCaller, projectId: string) {
      const receipt = await deps.service.lifecycle(
        caller,
        projectId,
        "archived",
      );
      const actor = await deps.access.actorFor(
        caller.id,
        await tenantOf(projectId),
      );
      for (const runId of (
        await projectRecords(runs, actor, projectId, true)
      ).keys())
        await runs.cancel(actor, runId, PROJECT_ARCHIVED);
      await deps.coordinators.release(projectId);
      await freeWorkspaces(projectId);
      return receipt;
    },

    // A restored project has a coordinator to write to again; it starts on the person's next message.
    async restore(caller: ProjectCaller, projectId: string) {
      const receipt = await deps.service.lifecycle(caller, projectId, "active");
      const actor = await deps.access.actorFor(
        caller.id,
        await tenantOf(projectId),
      );
      await deps.coordinators.ensure(actor, projectId);
      return receipt;
    },

    // Deleting erases the project's runs from Core, then everything the hub keeps of it: its tenant
    // and the rows under it, its documents and connections, what its runs' gates were answered and
    // granted with, its workspaces and its app repository.
    async remove(caller: ProjectCaller, projectId: string) {
      const tenantId = await tenantOf(projectId);
      if (!(await deps.access.authorizeProject(caller.id, projectId, "manage")))
        throw new RequestError(403, "forbidden");
      const actor = await deps.access.actorFor(caller.id, tenantId, {
        erase: true,
      });
      const { erased } = await runs.erase(actor, { project: projectId });
      await freeWorkspaces(projectId);
      await rm(appRepositoryPath(deps.dataDir, projectId), {
        recursive: true,
        force: true,
      });
      await db.transaction(async (tx) => {
        // Keyed by run alone, so they go by the runs Core erased.
        if (erased.length > 0) {
          await tx.delete(gateAnswer).where(inArray(gateAnswer.runId, erased));
          await tx.delete(toolGrant).where(inArray(toolGrant.runId, erased));
        }
        await tx.delete(artifact).where(eq(artifact.tenantId, tenantId));
        await tx.delete(serverKey).where(eq(serverKey.tenantId, tenantId));
        await tx
          .delete(modelProvider)
          .where(eq(modelProvider.tenantId, tenantId));
        await tx.delete(credential).where(eq(credential.tenantId, tenantId));
        await tx.delete(tenant).where(eq(tenant.id, tenantId));
      });
      return { ok: true as const, projectId };
    },
  };
}

export type ProjectLifecycle = ReturnType<typeof createProjectLifecycle>;
