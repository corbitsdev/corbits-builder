import { isDeepStrictEqual } from "node:util";
import { and, eq } from "drizzle-orm";
import type { DBExecutor } from "@intx/db";
import { settingsRecord } from "../db/schema.ts";
import { ProjectError } from "../projects/errors.ts";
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
export const personalScopeKey = (principalId: string) =>
  `principal:${principalId}`;
export function settingsScopeKey(projectId?: string) {
  if (projectId) return `project:${projectId}`;
  return "tenant";
}
export function validateProviderOverride(
  override: ProviderNames,
  tenant: ProviderNames,
) {
  if (override === null || tenant === null) return undefined;
  if (override.some((name) => !tenant.includes(name)))
    return "provider_override_exceeds_tenant_policy";
  return undefined;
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
      throw new ProjectError(409, "settings_version_limit");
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
        throw new ProjectError(409, "settings_version_limit");
      fields.plugins[plugin] = {
        value: change.value,
        version: current.version + 1,
      };
      if (!savedFields.includes("plugins")) savedFields.push("plugins");
    }
  }
  return { fields, savedFields, conflicts };
}

// Caller holds the project lock. This policy constrains new owner admission;
// it never rewrites a native run's already approved model bindings.
export async function assertProjectProviderAllowed(
  tx: DBExecutor,
  tenantId: string,
  projectId: string,
  providerName: string,
) {
  const rows = await tx
    .select()
    .from(settingsRecord)
    .where(eq(settingsRecord.tenantId, tenantId));
  for (const scopeKey of [settingsScopeKey(), settingsScopeKey(projectId)]) {
    const row = rows.find((row) => row.scopeKey === scopeKey);
    if (!row) continue;
    const names = SettingsFields.assert(row.fields).providerNames.value;
    if (names && !names.includes(providerName))
      throw new ProjectError(409, "provider_refused_by_settings");
  }
}
export async function loadSettingsAt(
  tx: DBExecutor,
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
export function loadSettings(
  tx: DBExecutor,
  tenantId: string,
  projectId?: string,
) {
  return loadSettingsAt(tx, tenantId, settingsScopeKey(projectId));
}
