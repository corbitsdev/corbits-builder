import { eq } from "drizzle-orm";
import { getAncestorChain, type DBExecutor } from "@intx/db";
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
import { project } from "../db/schema.ts";
import { ProjectError } from "../projects/errors.ts";
import {
  loadSettingsAt,
  savedPlugin,
  settingsScopeKey,
} from "../settings/policy.ts";
import { CATALOG } from "./catalog.ts";

/** The workspace whose Settings hold a project's plugin settings: the project tenant's parent. */
async function projectWorkspace(tx: DBExecutor, projectId: string) {
  const [row] = await tx
    .select({ tenantId: project.tenantId })
    .from(project)
    .where(eq(project.id, projectId));
  if (!row) throw new ProjectError(404, "project_not_found");
  const [, workspace] = await getAncestorChain(tx, row.tenantId);
  if (workspace === undefined)
    throw new ProjectError(409, "project_workspace_missing");
  return workspace;
}

/** Each plugin's settings as a project's work reads them, from its workspace. */
export async function projectPluginSettings(
  tx: DBExecutor,
  projectId: string,
): Promise<ResolvedPluginSettings> {
  const workspace = await projectWorkspace(tx, projectId);
  const { plugins } = await loadSettingsAt(tx, workspace, settingsScopeKey());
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
  tx: DBExecutor,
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
