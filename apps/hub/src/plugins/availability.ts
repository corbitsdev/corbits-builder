import { eq } from "drizzle-orm";
import type { Catalog } from "@corbits-builder/plugin-host/catalog";
import {
  isTurnedOff,
  resolveSettings,
} from "@corbits-builder/plugin-host/settings";
import { pluginTurnedOff } from "@corbits-builder/plugin-host/text";
import type {
  ResolvedPluginSettings,
  WorkAdmission,
  WorkStanding,
} from "@corbits-builder/schemas/plugin-settings";
import type { DatabaseExecutor } from "../db/index.ts";
import { project, tenant } from "../db/schema.ts";
import { RequestError } from "../http/errors.ts";
import { loadSettings, savedPlugin } from "../settings/policy.ts";
import { CATALOG } from "./catalog.ts";

/** The workspace whose Settings hold a project's plugin settings: the project tenant's parent. */
async function projectWorkspace(tx: DatabaseExecutor, projectId: string) {
  const [row] = await tx
    .select({ workspace: tenant.parentId })
    .from(project)
    .innerJoin(tenant, eq(tenant.id, project.tenantId))
    .where(eq(project.id, projectId));
  if (!row) throw new RequestError(404, "project_not_found");
  if (row.workspace === null)
    throw new RequestError(409, "project_workspace_missing");
  return row.workspace;
}

/** Each plugin's settings as a project's work reads them, from its workspace. */
export async function projectPluginSettings(
  tx: DatabaseExecutor,
  projectId: string,
): Promise<ResolvedPluginSettings> {
  const workspace = await projectWorkspace(tx, projectId);
  const { plugins } = await loadSettings(tx, workspace);
  const resolved: ResolvedPluginSettings = {};
  for (const [plugin, settings] of CATALOG.pluginSettings)
    resolved[plugin] = resolveSettings(
      settings,
      savedPlugin(plugins, plugin).value,
    );
  return resolved;
}

/** The one decision on new work of a plugin: refused while it is turned off, with a hint naming its Settings title. */
export async function admitWork(
  tx: DatabaseExecutor,
  projectId: string,
  work: WorkAdmission,
  catalog: Catalog,
): Promise<WorkStanding> {
  if (!CATALOG.pluginSettings.has(work.plugin)) return { admitted: true };
  const settings = await projectPluginSettings(tx, projectId);
  if (!isTurnedOff(settings, work.plugin)) return { admitted: true, settings };
  const title = catalog.pluginSettings.get(work.plugin)?.title ?? work.plugin;
  const hint = pluginTurnedOff(`${work.plugin} ${work.action}`, title);
  return { admitted: false, hint };
}
