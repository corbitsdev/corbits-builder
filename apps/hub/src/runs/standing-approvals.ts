// HubServices.approvals: what lets a run's call go without asking the person. A grant the person
// gave for the rest of the run, or, for installing packages only, the project's preference.
import { and, eq } from "drizzle-orm";
import { PACKAGE_INSTALL_TOOL } from "@corbits-builder/schemas/package-install";
import { installsAnyPackage } from "../config/preferences.ts";
import type { Database } from "../db/index.ts";
import { toolGrant } from "../db/schema.ts";
import type { HubServices } from "../services.ts";
import { loadSettings } from "../settings/policy.ts";

export function createStandingApprovals(deps: {
  readonly db: Database;
  /** The tenant that owns a project. */
  tenantOf(projectId: string): Promise<string>;
}): HubServices["approvals"] {
  const { db } = deps.db;
  return {
    async standing(runId, projectId, tool) {
      const [granted] = await db
        .select({ tool: toolGrant.tool })
        .from(toolGrant)
        .where(and(eq(toolGrant.runId, runId), eq(toolGrant.tool, tool)));
      if (granted) return true;
      // The one ask a project's preferences lift: installing any package without asking.
      if (tool !== PACKAGE_INSTALL_TOOL) return false;
      const { preferences } = await loadSettings(
        db,
        await deps.tenantOf(projectId),
        projectId,
      );
      return installsAnyPackage(preferences.value);
    },
    async grantAlways(runId, tool, userId) {
      await db
        .insert(toolGrant)
        .values({ runId, tool, grantedByUserId: userId })
        .onConflictDoNothing();
    },
  };
}
