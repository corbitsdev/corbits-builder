import { isDeepStrictEqual } from "node:util";
import { and, eq, inArray } from "drizzle-orm";
import type { DatabaseExecutor } from "../db/index.ts";
import { settingsRecord } from "../db/schema.ts";
import { RequestError } from "../http/errors.ts";
import {
  type ProviderNames,
  type PreferencesField,
  type ModelsField,
  type PluginsField,
  SettingsFields,
  type SettingsSave,
  type SettingsConflict,
} from "@corbits-builder/schemas/settings";
import {
  ownValue,
  type PluginSettingsValue,
} from "@corbits-builder/schemas/plugin-settings";

type ResolvedSettings = SettingsFields & {
  preferences: typeof PreferencesField.infer;
  models: typeof ModelsField.infer;
  plugins: typeof PluginsField.infer;
};

export const defaultSettings = (): ResolvedSettings => ({
  providerNames: { value: null, version: 0 },
  title: { value: null, version: 0 },
  preferences: { value: null, version: 0 },
  models: { value: null, version: 0 },
  plugins: {},
});
/** Whose settings a record holds: the tenant's, one of its projects', or the person's own in it. */
export type SettingsScope =
  | { readonly kind: "tenant" }
  | { readonly kind: "project"; readonly projectId: string }
  | { readonly kind: "personal" };

/** The record's key within its tenant; a personal record is keyed by the person it belongs to. */
export function scopeKey(
  scope: SettingsScope,
  person?: { readonly id: string },
): string {
  switch (scope.kind) {
    case "tenant":
      return "tenant";
    case "project":
      return `project:${scope.projectId}`;
    case "personal":
      if (person === undefined)
        throw new Error("a personal settings scope names its person");
      return `user:${person.id}`;
  }
}

/** Whether a project's provider list stays within its tenant's; either unset leaves it within. */
export function withinTenantPolicy(
  override: ProviderNames,
  tenant: ProviderNames,
): boolean {
  if (override === null || tenant === null) return true;
  return override.every((name) => tenant.includes(name));
}
/** A plugin's saved settings and their version; none saved yet is version 0. */
export function savedPlugin(
  saved: typeof PluginsField.infer,
  plugin: string,
): { value: PluginSettingsValue | null; version: number } {
  const row = ownValue(saved, plugin);
  if (row !== undefined) return row;
  return { value: null, version: 0 };
}
export function reduceSettings(current: SettingsFields, save: SettingsSave) {
  const resolved: ResolvedSettings = Object.assign(defaultSettings(), current);
  const fields = structuredClone(resolved);
  const savedFields: (keyof ResolvedSettings)[] = [];
  const conflicts: SettingsConflict[] = [];
  for (const field of [
    "providerNames",
    "title",
    "preferences",
    "models",
  ] as const) {
    const change = save.fields[field];
    if (!change) continue;
    if (change.baseVersion !== resolved[field].version) {
      conflicts.push({
        field,
        baseVersion: change.baseVersion,
        currentVersion: resolved[field].version,
        requestedValue: change.value,
        currentValue: resolved[field].value,
      });
      continue;
    }
    if (JSON.stringify(change.value) === JSON.stringify(resolved[field].value))
      continue;
    if (resolved[field].version >= Number.MAX_SAFE_INTEGER)
      throw new RequestError(409, "settings_version_limit");
    Object.assign(fields, {
      [field]: { value: change.value, version: resolved[field].version + 1 },
    });
    savedFields.push(field);
  }
  if (save.fields.plugins) {
    for (const [plugin, change] of Object.entries(save.fields.plugins)) {
      const current = savedPlugin(resolved.plugins, plugin);
      if (change.baseVersion !== current.version) {
        conflicts.push({
          field: "plugins",
          plugin,
          baseVersion: change.baseVersion,
          currentVersion: current.version,
          requestedValue: change.value,
          currentValue: current.value,
        });
        continue;
      }
      if (isDeepStrictEqual(change.value, current.value)) continue;
      if (current.version >= Number.MAX_SAFE_INTEGER)
        throw new RequestError(409, "settings_version_limit");
      fields.plugins[plugin] = {
        value: change.value,
        version: current.version + 1,
      };
      if (!savedFields.includes("plugins")) savedFields.push("plugins");
    }
  }
  return { fields, savedFields, conflicts };
}

/**
 * Whether the provider policies of the tenant chain and of the project let a run call the model
 * connection of this name: every `providerNames` saved for a tenant along the chain, or for the
 * project, that is not null must list it.
 */
export async function providerPolicy(
  db: DatabaseExecutor,
  chain: readonly string[],
  projectId?: string,
): Promise<(name: string) => boolean> {
  if (chain.length === 0) return () => true;
  const scopes = [scopeKey({ kind: "tenant" })];
  if (projectId) scopes.push(scopeKey({ kind: "project", projectId }));
  const rows = await db
    .select({ fields: settingsRecord.fields })
    .from(settingsRecord)
    .where(
      and(
        inArray(settingsRecord.tenantId, [...chain]),
        inArray(settingsRecord.scopeKey, scopes),
      ),
    );
  const lists = rows
    .map((row) => SettingsFields.assert(row.fields).providerNames.value)
    .filter((names) => names !== null);
  return (name) => lists.every((names) => names.includes(name));
}
export async function loadSettingsAt(
  tx: DatabaseExecutor,
  tenantId: string,
  scopeKey: string,
): Promise<ResolvedSettings> {
  const [row] = await tx
    .select()
    .from(settingsRecord)
    .where(
      and(
        eq(settingsRecord.tenantId, tenantId),
        eq(settingsRecord.scopeKey, scopeKey),
      ),
    );
  if (!row) return defaultSettings();
  return {
    ...defaultSettings(),
    ...SettingsFields.assert(structuredClone(row.fields)),
  };
}
/** The project's settings record, or the tenant's own without a project. */
export function loadSettings(
  tx: DatabaseExecutor,
  tenantId: string,
  projectId?: string,
) {
  return loadSettingsAt(
    tx,
    tenantId,
    scopeKey(projectId ? { kind: "project", projectId } : { kind: "tenant" }),
  );
}
