import { isDeepStrictEqual } from "node:util";
import { safeFetch } from "@corbits-builder/isolation/safe-fetch";
import { env, readEnv } from "../db/environment.ts";
import {
  CustomApi,
  Effort,
  ModelChoice,
  type ModelCatalog,
  type RoleBinding,
} from "@corbits-builder/schemas/models";
import {
  ownValue,
  PluginSettingsValue,
} from "@corbits-builder/schemas/plugin-settings";
import { NotificationPreferences } from "@corbits-builder/schemas/notifications";
import {
  AppFolderSettings,
  QuestionsPreference,
} from "@corbits-builder/schemas/settings";
import { type } from "arktype";
import { json, readJsonBody, refuse } from "../auth/router.ts";
import type { CatalogRow, Vault } from "../credentials/vault.ts";
import type { Store } from "../db/store.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { settingIssues } from "../plugins/settings.ts";
import {
  CUSTOM_APIS,
  MODEL_PRESETS,
  MODEL_PROVIDERS,
  PROFILES,
  type Profile,
} from "@corbits-builder/ai/catalog";

type Field = { value: unknown; version: number };
type ScopeRecord = {
  providerNames?: Field;
  title?: Field;
  models?: Field;
  preferences?: Field;
  appFolders?: Field;
  plugins?: Record<string, Field>;
};
type PluginChange = { value: PluginSettingsValue; baseVersion: number };
type SingleFieldName =
  | "providerNames"
  | "title"
  | "models"
  | "preferences"
  | "appFolders";

const SINGLE_FIELDS: readonly SingleFieldName[] = [
  "providerNames",
  "title",
  "models",
  "preferences",
  "appFolders",
];

const FieldSchema = type({ value: "unknown", version: "number" });
const ScopeRecordSchema = type({
  "providerNames?": FieldSchema,
  "title?": FieldSchema,
  "models?": FieldSchema,
  "preferences?": FieldSchema,
  "appFolders?": FieldSchema,
  "plugins?": { "[string]": FieldSchema },
});

export const BuilderPreferences = type({
  "+": "reject",
  "personality?": "'warm' | 'direct' | 'playful' | 'formal'",
  "verbosity?": "'terse' | 'balanced' | 'detailed'",
  "technicalSpeak?": "'plain' | 'mixed' | 'technical'",
  "questions?": QuestionsPreference,
  "askBeforeDesign?": "boolean",
  "askBeforeBuild?": "boolean",
  "notifications?": NotificationPreferences,
});
export type BuilderPreferences = typeof BuilderPreferences.infer;

const CustomProviderSchema = type({
  id: "string",
  name: "string",
  api: CustomApi,
  baseURL: "string",
  keyless: "boolean",
  catalogId: "string",
  models: type({
    id: "string",
    "label?": "string",
    "contextWindow?": "number",
    "maxOutputTokens?": "number",
    "efforts?": Effort.array(),
  }).array(),
});
const CustomProviderListSchema = CustomProviderSchema.array();

export type CustomProvider = typeof CustomProviderSchema.infer;

const FieldChangeSchema = type({
  value: "unknown",
  baseVersion: "number.integer >= 0",
});
const PluginChangeSchema = type({
  value: PluginSettingsValue,
  baseVersion: "number.integer >= 0",
});
const SaveSettingsBody = type({
  "fields?": {
    "providerNames?": FieldChangeSchema,
    "title?": FieldChangeSchema,
    "models?": FieldChangeSchema,
    "preferences?": FieldChangeSchema,
    "appFolders?": FieldChangeSchema,
    "plugins?": { "[string]": PluginChangeSchema },
  },
});

function bucket(store: Store, tenantId: string) {
  store.state.settings[tenantId] ??= {};
  return store.state.settings[tenantId];
}

// Why a plugin settings save is refused, in the shape the Settings page reads; undefined when every
// changed key fits. An unchanged key passes, so a value the plugin no longer accepts stays until replaced.
function pluginRefusal(
  saved: Record<string, Field>,
  asked: Record<string, PluginChange>,
) {
  for (const [plugin, change] of Object.entries(asked)) {
    const settings = CATALOG.pluginSettings.get(plugin);
    if (settings === undefined)
      return json({ code: "unknown_plugin_settings", plugin }, 400);
    const parsedBefore = PluginSettingsValue(ownValue(saved, plugin)?.value);
    const before =
      parsedBefore instanceof type.errors ? undefined : parsedBefore;
    for (const [key, value] of Object.entries(change.value)) {
      if (before && isDeepStrictEqual(ownValue(before, key), value)) continue;
      const problems = settingIssues(settings, key, value);
      if (problems.length > 0)
        return json(
          { code: "invalid_plugin_setting", plugin, key, problems },
          400,
        );
    }
  }
  return undefined;
}

export function scopeRecord(
  store: Store,
  tenantId: string,
  scope: string,
): ScopeRecord {
  const settings = bucket(store, tenantId);
  const existing = ScopeRecordSchema(settings[scope]);
  if (!(existing instanceof type.errors)) return existing;
  const fresh: ScopeRecord = {};
  settings[scope] = fresh;
  return fresh;
}

// The plugins field holds each plugin's own versioned value, so it has no value of its own.
export function pluginsOf(record: ScopeRecord): Record<string, Field> {
  record.plugins ??= {};
  return record.plugins;
}

export function recordView(
  record: ScopeRecord,
  scope: "tenant" | "project" | "personal",
  projectId?: string,
) {
  const fields: Record<string, unknown> = {
    providerNames: record.providerNames ?? { value: null, version: 0 },
    title: record.title ?? { value: null, version: 0 },
  };
  if (record.models !== undefined) fields["models"] = record.models;
  if (record.preferences !== undefined)
    fields["preferences"] = record.preferences;
  if (record.appFolders !== undefined) fields["appFolders"] = record.appFolders;
  if (record.plugins !== undefined) fields["plugins"] = record.plugins;
  return { scope, ...(projectId ? { projectId } : {}), fields };
}

export function customProviders(
  store: Store,
  tenantId: string,
): CustomProvider[] {
  const settings = bucket(store, tenantId);
  const existing = CustomProviderListSchema(settings["customProviders"]);
  if (!(existing instanceof type.errors)) return existing;
  const fresh: CustomProvider[] = [];
  settings["customProviders"] = fresh;
  return fresh;
}

export function liveCatalogRows(vault: Vault, tenantId: string): CatalogRow[] {
  return vault.data.catalog.filter(
    (row) =>
      row.tenantId === tenantId &&
      !row.disabled &&
      (row.credentialId === null ||
        (vault.isActive(tenantId, row.credentialId) &&
          !vault.isUserSecretCredential(tenantId, row.credentialId))),
  );
}

export function baseProfiles(store: Store, tenantId: string): Profile[] {
  return [...PROFILES, ...customProviders(store, tenantId).map(customProfile)];
}

export function allProfiles(
  store: Store,
  tenantId: string,
  userId?: string,
): Profile[] {
  const base = baseProfiles(store, tenantId);
  const seen = new Set(base.map((profile) => profile.id));
  const saved = savedCustomProfiles(store, tenantId, userId).filter((entry) => {
    if (seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  });
  return [...base, ...saved];
}

export function connectedProviderIds(
  store: Store,
  vault: Vault,
  tenantId: string,
): Set<string> {
  const rows = liveCatalogRows(vault, tenantId);
  const customs = customProviders(store, tenantId);
  const customCatalogIds = new Set(customs.map((custom) => custom.catalogId));
  const shippedRows = rows.filter((row) => !customCatalogIds.has(row.id));
  const ids = new Set<string>();
  for (const entry of MODEL_PROVIDERS)
    if (shippedRows.some((row) => row.plugin === entry.plugin))
      ids.add(entry.id);
  for (const custom of customs)
    if (rows.some((row) => row.id === custom.catalogId)) ids.add(custom.id);
  return ids;
}

export function isRunnableProfile(
  store: Store,
  vault: Vault,
  tenantId: string,
  id: string | undefined,
  userId?: string,
): boolean {
  if (id === undefined) return false;
  const connected = connectedProviderIds(store, vault, tenantId);
  const profile = allProfiles(store, tenantId, userId).find(
    (candidate) => candidate.id === id,
  );
  return (
    profile !== undefined &&
    Object.values(profile.tiers).every((binding) =>
      connected.has(binding.provider),
    )
  );
}

export function selectDefaultProfile(
  store: Store,
  vault: Vault,
  tenantId: string,
  profileId: string,
  userId?: string,
) {
  setDefaultProfileInScope(store, tenantId, "tenant", profileId, (id) =>
    isRunnableProfile(store, vault, tenantId, id),
  );
  if (userId !== undefined)
    setDefaultProfileInScope(
      store,
      tenantId,
      `personal:${userId}`,
      profileId,
      (id) => isRunnableProfile(store, vault, tenantId, id, userId),
    );
}

export async function registerOAuthProvider(
  store: Store,
  vault: Vault,
  input: Omit<CustomProvider, "keyless" | "catalogId"> & {
    tenantId: string;
    userId?: string;
    credentialId: string;
  },
): Promise<{ providerId: string; profileId: string }> {
  const now = new Date().toISOString();
  const row: CatalogRow = {
    id: crypto.randomUUID(),
    tenantId: input.tenantId,
    name: input.name,
    plugin: input.api,
    baseURL: input.baseURL,
    credentialId: input.credentialId,
    disabled: false,
    createdAt: now,
    updatedAt: now,
  };
  vault.data.catalog.push(row);
  const list = customProviders(store, input.tenantId);
  const existing = list.find((candidate) => candidate.id === input.id);
  let entry: CustomProvider;
  if (existing) {
    const previousId = existing.catalogId;
    Object.assign(existing, {
      name: input.name,
      api: input.api,
      baseURL: input.baseURL,
      keyless: false,
      catalogId: row.id,
      models: input.models,
    });
    entry = existing;
    const oldRow = vault.data.catalog.find(
      (candidate) =>
        candidate.id === previousId && candidate.tenantId === input.tenantId,
    );
    if (oldRow) {
      vault.data.catalog = vault.data.catalog.filter(
        (candidate) => candidate !== oldRow,
      );
      if (
        oldRow.credentialId !== null &&
        oldRow.credentialId !== input.credentialId
      ) {
        vault.data.credentials = vault.data.credentials.filter(
          (cred) =>
            !(
              cred.id === oldRow.credentialId &&
              cred.tenantId === input.tenantId
            ),
        );
      }
    }
  } else {
    entry = {
      id: input.id,
      name: input.name,
      api: input.api,
      baseURL: input.baseURL,
      keyless: false,
      catalogId: row.id,
      models: input.models,
    };
    list.push(entry);
  }
  await vault.save();
  const profileId = customProfile(entry).id;
  selectDefaultProfile(store, vault, input.tenantId, profileId, input.userId);
  await store.save();
  return { providerId: entry.id, profileId };
}

export const customProfile = (provider: CustomProvider): Profile => {
  const model = provider.models[0]?.id ?? "";
  const binding = (effort: RoleBinding["effort"]) => ({
    provider: provider.id,
    model,
    effort,
  });
  return {
    id: `${provider.id.replace(/[^a-z0-9_]/g, "_")}_default`,
    label: `${provider.name} Default`,
    hint: `${model} does the work.`,
    tiers: {
      low: binding("low"),
      medium: binding("medium"),
      high: binding("high"),
      max: binding("max"),
    },
  };
};

export function choiceOf(
  store: Store,
  tenantId: string,
  scope: string,
): ModelChoice | undefined {
  const parsed = ModelChoice(scopeRecord(store, tenantId, scope).models?.value);
  return parsed instanceof type.errors ? undefined : parsed;
}

export function savedCustomProfiles(
  store: Store,
  tenantId: string,
  userId?: string,
): Profile[] {
  const personalScopes = Object.keys(
    store.state.settings[tenantId] ?? {},
  ).filter((scope) => scope.startsWith("personal:"));
  const scopes =
    userId !== undefined
      ? [`personal:${userId}`, "tenant"]
      : ["tenant", ...personalScopes];
  return scopes.flatMap((scope) =>
    (choiceOf(store, tenantId, scope)?.custom ?? []).map(
      ({ id, label, tiers }) => ({ id, label, hint: "", tiers }),
    ),
  );
}

export function setDefaultProfileInScope(
  store: Store,
  tenantId: string,
  scope: string,
  profileId: string,
  isRunnable: (id: string | undefined) => boolean,
) {
  const record = scopeRecord(store, tenantId, scope);
  const parsed = ModelChoice(record.models?.value);
  const choice = parsed instanceof type.errors ? undefined : parsed;
  if (isRunnable(choice?.profile)) return;
  const next: ModelChoice = {
    ...(choice?.custom ? { custom: choice.custom } : {}),
    profile: profileId,
  };
  record.models = {
    value: next,
    version: (record.models?.version ?? 0) + 1,
  };
}

export function parsePluginSettingsValue(
  value: unknown,
): PluginSettingsValue | null {
  const parsed = PluginSettingsValue(value);
  return parsed instanceof type.errors ? null : parsed;
}

export function parseBuilderPreferences(value: unknown): BuilderPreferences {
  const parsed = BuilderPreferences(value);
  return parsed instanceof type.errors ? {} : parsed;
}

export function parseAppFolderSettings(value: unknown): AppFolderSettings {
  const parsed = AppFolderSettings(value);
  return parsed instanceof type.errors ? {} : parsed;
}

function stripAnthropicVersion(baseURL: string): string {
  const trimmed = baseURL.endsWith("/") ? baseURL.slice(0, -1) : baseURL;
  return trimmed.endsWith("/v1") ? trimmed.slice(0, -3) : trimmed;
}

export function resolveBaseURL(
  plugin: string,
  rowBaseURL: string,
  fallback: string | undefined,
): string | undefined {
  // The Anthropic adapter adds the version path itself.
  const baseURL =
    plugin === "anthropic" ? stripAnthropicVersion(rowBaseURL) : rowBaseURL;
  return baseURL || fallback;
}

export function catalogProviders(
  store: Store,
  tenantId: string,
  rows: CatalogRow[],
): ModelCatalog["providers"] {
  const customs = customProviders(store, tenantId);
  const customCatalogIds = new Set(customs.map((custom) => custom.catalogId));
  const shippedRows = rows.filter((row) => !customCatalogIds.has(row.id));
  return [
    ...MODEL_PROVIDERS.map((entry) => ({
      id: entry.id,
      plugin: entry.plugin,
      kind: entry.kind,
      label: entry.label,
      hint: entry.hint,
      baseURL: entry.baseURL,
      models: entry.models.map((model) => ({ ...model })),
      connections: shippedRows
        .filter((row) => row.plugin === entry.plugin)
        .map(
          (row): ModelCatalog["providers"][number]["connections"][number] => ({
            id: row.id,
            name: row.name,
            status: "connected",
            credentialSet: row.credentialId !== null,
          }),
        ),
    })),
    ...customs.map((custom): ModelCatalog["providers"][number] => ({
      id: custom.id,
      plugin: custom.api,
      kind: "custom",
      label: custom.name,
      hint: CUSTOM_APIS[custom.api],
      baseURL: custom.baseURL,
      models: custom.models,
      connections: rows
        .filter((row) => row.id === custom.catalogId)
        .map((row) => ({
          id: row.id,
          name: row.name,
          credentialSet: row.credentialId !== null,
          keyless: custom.keyless,
        })),
    })),
  ];
}

export function catalogModelPresets(): NonNullable<
  ModelCatalog["modelPresets"]
> {
  return MODEL_PRESETS.map((preset) => ({
    id: preset.id,
    label: preset.label,
    family: preset.family,
    api: preset.api,
    contextWindow: preset.contextWindow,
    ...(preset.maxOutputTokens !== undefined
      ? { maxOutputTokens: preset.maxOutputTokens }
      : {}),
    ...(preset.efforts !== undefined ? { efforts: [...preset.efforts] } : {}),
  }));
}

export async function saveSettingsRecord(
  store: Store,
  request: Request,
  tenantId: string,
  scope: string,
  view: "tenant" | "project" | "personal",
  projectId?: string,
): Promise<Response> {
  const body = SaveSettingsBody(await readJsonBody(request));
  if (body instanceof type.errors)
    return refuse(400, "invalid_settings", body.summary);
  const preferencesChange = body.fields?.preferences;
  if (preferencesChange !== undefined) {
    const parsedPreferences = BuilderPreferences(preferencesChange.value);
    if (parsedPreferences instanceof type.errors)
      return refuse(400, "invalid_preferences", parsedPreferences.summary);
  }
  const appFoldersChange = body.fields?.appFolders;
  if (appFoldersChange !== undefined) {
    // What may run as a person on their machine is theirs to say, not a workspace's or a project's.
    if (view !== "personal")
      return refuse(
        400,
        "personal_setting",
        "The projects folder and the sandbox mode are personal settings.",
      );
    const parsedAppFolders = AppFolderSettings.or("null")(
      appFoldersChange.value,
    );
    if (parsedAppFolders instanceof type.errors)
      return refuse(400, "invalid_app_folders", parsedAppFolders.summary);
  }
  const record = scopeRecord(store, tenantId, scope);
  const plugins = body.fields?.plugins;
  const refused = plugins && pluginRefusal(pluginsOf(record), plugins);
  if (refused) return refused;
  const savedFields: string[] = [];
  const conflicts: unknown[] = [];
  for (const name of SINGLE_FIELDS) {
    const change = body.fields?.[name];
    if (change === undefined) continue;
    const held = record[name] ?? { value: null, version: 0 };
    if (held.version !== change.baseVersion) {
      conflicts.push({
        field: name,
        baseVersion: change.baseVersion,
        currentVersion: held.version,
        requestedValue: change.value,
        currentValue: held.value,
      });
      continue;
    }
    record[name] = { value: change.value, version: held.version + 1 };
    savedFields.push(name);
  }
  if (plugins !== undefined) {
    const current = pluginsOf(record);
    let savedPlugin = false;
    for (const [plugin, change] of Object.entries(plugins)) {
      const held = current[plugin] ?? { value: null, version: 0 };
      if (held.version !== change.baseVersion) {
        conflicts.push({
          field: "plugins",
          plugin,
          baseVersion: change.baseVersion,
          currentVersion: held.version,
          requestedValue: change.value,
          currentValue: held.value,
        });
        continue;
      }
      current[plugin] = { value: change.value, version: held.version + 1 };
      savedPlugin = true;
    }
    if (savedPlugin) {
      record.plugins = current;
      savedFields.push("plugins");
    }
  }
  await store.save();
  return json({
    record: recordView(record, view, projectId),
    savedFields,
    conflicts,
  });
}

/** Tries a key against the provider's model list once; the key is not kept. */
export async function probeProvider(
  plugin: string,
  baseURL: string | undefined,
  secret: string | undefined,
) {
  const shipped = MODEL_PROVIDERS.find((entry) => entry.plugin === plugin);
  const chosen =
    baseURL !== undefined && baseURL !== "" ? baseURL : shipped?.baseURL;
  if (!chosen) return "unavailable";
  const base = chosen.endsWith("/") ? chosen.slice(0, -1) : chosen;
  const anthropic = plugin === "anthropic";
  let rawUrl = `${base}/models`;
  if (anthropic) rawUrl = `${stripAnthropicVersion(chosen)}/v1/models`;
  else if (plugin === "google-genai") rawUrl = `${base}/v1beta/models`;
  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    return "unavailable";
  }
  if (target.protocol !== "http:" && target.protocol !== "https:")
    return "unavailable";
  if (target.username !== "" || target.password !== "") return "unavailable";
  const headers: Record<string, string> = {};
  if (secret && anthropic)
    Object.assign(headers, {
      "x-api-key": secret,
      "anthropic-version": "2023-06-01",
    });
  else if (secret && plugin === "google-genai")
    headers["x-goog-api-key"] = secret;
  else if (secret) headers["authorization"] = `Bearer ${secret}`;
  const allowPrivate =
    env.BUILDER_SINGLE_USER === true ||
    readEnv("NODE_ENV") !== "production" ||
    readEnv("BUILDER_ALLOW_PRIVATE_PROVIDERS") === "1";
  try {
    const response = await safeFetch(
      target,
      {
        headers,
        signal: AbortSignal.timeout(10_000),
      },
      { allowPrivate, maxRedirects: 0 },
    );
    if (response.ok) return "connected";
    return response.status === 401 || response.status === 403
      ? "refused"
      : "unavailable";
  } catch {
    return "unavailable";
  }
}
