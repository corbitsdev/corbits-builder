import { and, eq } from "drizzle-orm";
import type { ModelChoice } from "@corbits-builder/schemas/models";
import {
  MODEL_CHOICE_REFUSALS,
  frozenModelChoice,
  providerOfRow,
  resolveModelChoice,
  type ModelDirectory,
} from "../config/models.ts";
import {
  callable,
  enabledConnections,
  type EnabledConnection,
} from "../credentials/model-providers.ts";
import type { Database } from "../db/index.ts";
import { project, settingsRecord, tenant } from "../db/schema.ts";
import { modelDirectory } from "../settings/custom-providers.ts";
import {
  loadSettings,
  loadSettingsAt,
  providerPolicy,
  scopeKey,
} from "../settings/policy.ts";
import { tenantChainIds } from "../access/index.ts";
import { RequestError } from "../http/errors.ts";

/**
 * The provider entries a tenant, or a project in it, can run on: each of `connections` that a run
 * can call and the provider policies allow, as a model binding would choose it.
 */
export function connectedProviders(
  directory: ModelDirectory,
  connections: readonly EnabledConnection[],
  permitted: (name: string) => boolean,
): string[] {
  const ids = connections
    .filter((row) => callable(directory, row) && permitted(row.name))
    .map((row) => providerOfRow(directory, row)?.id)
    .filter((id) => id !== undefined);
  return [...new Set(ids)];
}

/**
 * What a project's model choice and binding are made from, read once: its tenant, the enabled
 * connections up its chain, the providers they offer, the provider policies over them and the
 * providers they leave connected.
 */
export type ProjectModels = {
  readonly projectId: string;
  readonly tenantId: string;
  /** The workspace that keeps the person's own choice: the project tenant's parent. */
  readonly workspaceId: string | null;
  readonly connections: readonly EnabledConnection[];
  readonly directory: ModelDirectory;
  readonly permitted: (name: string) => boolean;
  readonly connected: readonly string[];
};

export async function projectModels(
  db: Database["db"],
  projectId: string,
): Promise<ProjectModels> {
  const [row] = await db
    .select({ tenantId: project.tenantId, workspaceId: tenant.parentId })
    .from(project)
    .innerJoin(tenant, eq(tenant.id, project.tenantId))
    .where(eq(project.id, projectId));
  if (row === undefined) throw new RequestError(404, "project_not_found");
  const chain = await tenantChainIds(db, row.tenantId);
  const connections = await enabledConnections(db, chain);
  const directory = await modelDirectory(db, connections);
  const permitted = await providerPolicy(db, chain, projectId);
  return {
    projectId,
    tenantId: row.tenantId,
    workspaceId: row.workspaceId,
    connections,
    directory,
    permitted,
    connected: connectedProviders(directory, connections, permitted),
  };
}

/**
 * The choice a project's roles run on. A project keeps the profile it started with; one that has
 * none this server can run on a connected provider takes the person's own choice or the only
 * connected provider's profile, and keeps that from then on.
 */
export async function projectModelChoice(
  db: Database["db"],
  models: ProjectModels,
  userId: string,
): Promise<ModelChoice> {
  const { projectId, tenantId, workspaceId, directory, connected } = models;
  const { models: kept } = await loadSettings(db, tenantId, projectId);
  const frozen = frozenModelChoice(directory, kept.value, [...connected]);
  if (frozen) return frozen;
  const personal =
    workspaceId === null
      ? null
      : (
          await loadSettingsAt(
            db,
            workspaceId,
            scopeKey({ kind: "personal" }, { id: userId }),
          )
        ).models.value;
  const resolved = resolveModelChoice(directory, personal, [...connected]);
  if ("refused" in resolved)
    throw new RequestError(409, resolved.refused, {
      message: MODEL_CHOICE_REFUSALS[resolved.refused],
    });
  const key = scopeKey({ kind: "project", projectId });
  const fields = await loadSettingsAt(db, tenantId, key);
  await db
    .update(settingsRecord)
    .set({
      fields: {
        ...fields,
        models: { value: resolved.choice, version: fields.models.version + 1 },
      },
    })
    .where(
      and(
        eq(settingsRecord.tenantId, tenantId),
        eq(settingsRecord.scopeKey, key),
      ),
    );
  return resolved.choice;
}
