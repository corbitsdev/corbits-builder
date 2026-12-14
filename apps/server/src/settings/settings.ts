import { CODEX_BASE_URL, CODEX_PROVIDER } from "@corbits/codex-provider";
import type { Model } from "@corbits-builder/ai";
import {
  CustomProviderCreate,
  CustomProviderUpdate,
  ModelChoice,
  ProviderTest,
  type CustomApi,
  type ModelCatalog,
} from "@corbits-builder/schemas/models";
import {
  ownValue,
  type ResolvedPluginSettings,
  type WorkAdmission,
  type WorkStanding,
} from "@corbits-builder/schemas/plugin-settings";
import { type } from "arktype";
import { mayChange, personOf } from "../auth/auth.ts";
import { json, readJsonBody, refuse, requireParam, type Router } from "../auth/router.ts";
import type { CodexKeys } from "../credentials/logins.ts";
import type { PluginCredentials } from "../credentials/plugin-credentials.ts";
import type { CatalogRow, Vault } from "../credentials/vault.ts";
import type { Store } from "../db/store.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { describeSettings, invalidSettings, isTurnedOff, resolveSettings } from "../plugins/settings.ts";
import {
  AGENT_TIER,
  CUSTOM_APIS,
  DEFAULT_MAX_OUTPUT_TOKENS,
  EFFORTS,
  MODEL_PROVIDERS,
  PROFILES,
  ROLES,
  TIERS,
  type Effort,
  type Profile,
} from "@corbits-builder/ai/catalog";
import {
  catalogModelPresets,
  catalogProviders,
  customProfile,
  customProviders,
  parseBuilderPreferences,
  parsePluginSettingsValue,
  pluginsOf,
  probeProvider,
  recordView,
  resolveBaseURL,
  savedCustomProfiles,
  saveSettingsRecord,
  scopeRecord,
  setDefaultProfileInScope,
  type BuilderPreferences,
} from "./settings-records.ts";

export type PluginAccess = ReturnType<Settings["pluginAccess"]>;

const SETTINGS_BASE = "/api/tenants/:tenantId/settings";
const CUSTOM_API_IDS: readonly CustomApi[] = ["openai-compatible", "openai-responses", "anthropic"];

/** The settings pages, the model catalog, and the model the agent runs on. */
export class Settings {
  constructor(
    private readonly store: Store,
    private readonly vault: Vault,
    private readonly codexKeys: CodexKeys,
    private readonly credentials: PluginCredentials,
  ) {}

  private savedPlugins(tenantId: string) {
    return pluginsOf(scopeRecord(this.store, tenantId, "tenant"));
  }

  /** Each plugin with settings: whether it is on and its values, as the workspace saved them. */
  pluginSettings(tenantId: string): ResolvedPluginSettings {
    const saved = this.savedPlugins(tenantId);
    const resolved: ResolvedPluginSettings = {};
    for (const [plugin, settings] of CATALOG.pluginSettings)
      resolved[plugin] = resolveSettings(settings, parsePluginSettingsValue(ownValue(saved, plugin)?.value));
    return resolved;
  }

  /** Resolved Builder preferences for this workspace, with personal scope overriding tenant scope. */
  preferencesFor(tenantId: string, userId?: string): BuilderPreferences {
    const tenant = parseBuilderPreferences(scopeRecord(this.store, tenantId, "tenant").preferences?.value);
    if (userId === undefined) return tenant;
    const personal = parseBuilderPreferences(scopeRecord(this.store, tenantId, `personal:${userId}`).preferences?.value);
    return { ...tenant, ...personal };
  }

  /**
   * What a project's plugin actions may use in this workspace, in the shape the plugin host asks
   * for: whether a credential is saved, the credential as a run sends it, and whether new work of a
   * plugin may start, refused while the person turned the plugin off.
   */
  pluginAccess(tenantId: string) {
    return {
      hasCredential: async (name: string) => this.credentials.has(tenantId, name),
      credential: (name: string) => this.credentials.resolve(tenantId, name),
      preferences: (userId?: string) => this.preferencesFor(tenantId, userId),
      pluginSettings: () => this.pluginSettings(tenantId),
      workStanding: async (work: WorkAdmission): Promise<WorkStanding> => {
        if (!CATALOG.pluginSettings.has(work.plugin)) return { admitted: true };
        const settings = this.pluginSettings(tenantId);
        if (!isTurnedOff(settings, work.plugin)) return { admitted: true, settings };
        const title = CATALOG.pluginSettings.get(work.plugin)?.title ?? work.plugin;
        return {
          admitted: false,
          hint: `${work.plugin} ${work.action} did not start: the person turned ${title} off in Settings. Carry on with the rest of the work, and tell the person if it needs ${title}.`,
        };
      },
    };
  }

  private liveRows(tenantId: string): CatalogRow[] {
    return this.vault.data.catalog.filter(
      (row) =>
        row.tenantId === tenantId &&
        !row.disabled &&
        (row.credentialId === null || !this.vault.isUserSecretCredential(tenantId, row.credentialId)),
    );
  }

  private baseProfiles(tenantId: string): Profile[] {
    return [...PROFILES, ...customProviders(this.store, tenantId).map(customProfile)];
  }

  /** The profiles this workspace can run: shipped, custom-provider defaults, and saved custom profiles. */
  profiles(tenantId: string, userId?: string): Profile[] {
    const base = this.baseProfiles(tenantId);
    const seen = new Set(base.map((profile) => profile.id));
    const saved: Profile[] = [];
    for (const entry of savedCustomProfiles(this.store, tenantId, userId)) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      saved.push(entry);
    }
    return [...base, ...saved];
  }

  private connected(tenantId: string): Set<string> {
    const rows = this.liveRows(tenantId);
    const customs = customProviders(this.store, tenantId);
    const customCatalogIds = new Set(customs.map((custom) => custom.catalogId));
    const shippedRows = rows.filter((row) => !customCatalogIds.has(row.id));
    const ids = new Set<string>();
    for (const entry of MODEL_PROVIDERS) if (shippedRows.some((row) => row.plugin === entry.plugin)) ids.add(entry.id);
    for (const custom of customs) if (rows.some((row) => row.id === custom.catalogId)) ids.add(custom.id);
    return ids;
  }

  catalog(tenantId: string): ModelCatalog {
    const rows = this.liveRows(tenantId);
    const connected = this.connected(tenantId);
    const providers = catalogProviders(this.store, tenantId, rows);
    const profiles = this.baseProfiles(tenantId).map((profile) => ({
      ...profile,
      available: Object.values(profile.tiers).every((binding) => connected.has(binding.provider)),
    }));
    const runnable = profiles.filter((profile) => profile.available);
    const automatic = runnable[0];
    return {
      providers,
      modelPresets: catalogModelPresets(),
      roles: ROLES,
      tiers: [...TIERS],
      efforts: [...EFFORTS],
      customApis: CUSTOM_API_IDS.map((id) => ({ id, label: CUSTOM_APIS[id] })),
      profiles,
      ...(automatic
        ? { automaticProfile: automatic.id }
        : {
            unresolved: { code: "model_provider_missing", message: "Connect a model provider to start." },
          }),
    };
  }

  private choice(tenantId: string, userId: string | undefined): ModelChoice | undefined {
    const personal = userId ? scopeRecord(this.store, tenantId, `personal:${userId}`).models : undefined;
    const tenant = scopeRecord(this.store, tenantId, "tenant").models;
    const parsed = ModelChoice(personal?.value ?? tenant?.value);
    return parsed instanceof type.errors ? undefined : parsed;
  }

  private isRunnableProfile(tenantId: string, id: string | undefined, userId?: string): boolean {
    if (id === undefined) return false;
    const connected = this.connected(tenantId);
    const profile = this.profiles(tenantId, userId).find((candidate) => candidate.id === id);
    return profile !== undefined && Object.values(profile.tiers).every((binding) => connected.has(binding.provider));
  }

  /** The profile a new project starts on: the person's choice when it can run, else the first one that can. */
  profileFor(tenantId: string, userId: string | undefined, requested?: string): string | undefined {
    if (requested && this.isRunnableProfile(tenantId, requested, userId)) return requested;
    const chosen = this.choice(tenantId, userId)?.profile;
    if (this.isRunnableProfile(tenantId, chosen, userId)) return chosen;
    return this.catalog(tenantId).automaticProfile;
  }

  private async codexModel(tenantId: string, row: CatalogRow, credentialId: string, model: string, contextWindow: number | undefined, effort: Effort): Promise<Model> {
    const { key, accountId } = await this.codexKeys.keyFor(tenantId, credentialId);
    return {
      provider: row.plugin,
      baseURL: row.baseURL || CODEX_BASE_URL,
      model,
      key,
      maxTokens: DEFAULT_MAX_OUTPUT_TOKENS,
      effort,
      ...(contextWindow ? { contextWindow } : {}),
      quirks: { productName: "Builder", environmentTagName: "builder_environment", ...(accountId ? { accountId } : {}) },
    };
  }

  /** The model, endpoint and key the agent loop calls for a profile. */
  async modelFor(tenantId: string, profileId: string, userId?: string): Promise<Model | undefined> {
    const profile = this.profiles(tenantId, userId).find((candidate) => candidate.id === profileId);
    const binding = profile?.tiers[AGENT_TIER];
    if (!binding) return undefined;
    const customs = customProviders(this.store, tenantId);
    const custom = customs.find((candidate) => candidate.id === binding.provider);
    const customCatalogIds = new Set(customs.map((entry) => entry.catalogId));
    const shipped = MODEL_PROVIDERS.find((entry) => entry.id === binding.provider);
    const matching = this.liveRows(tenantId).filter(
      (candidate) =>
        (custom
          ? candidate.id === custom.catalogId
          : !customCatalogIds.has(candidate.id) && candidate.plugin === shipped?.plugin) &&
        (candidate.credentialId === null || this.vault.isActive(tenantId, candidate.credentialId)),
    );
    const row = matching.reduce<CatalogRow | undefined>(
      (latest, candidate) => (latest === undefined || candidate.updatedAt >= latest.updatedAt ? candidate : latest),
      undefined,
    );
    if (!row) return undefined;
    if (row.plugin === CODEX_PROVIDER && row.credentialId) {
      return this.codexModel(tenantId, row, row.credentialId, binding.model, shipped?.contextWindow, binding.effort);
    }
    const key = row.credentialId ? await this.vault.secretOf(tenantId, row.credentialId) : "none";
    if (key === undefined) return undefined;
    const customModel = custom?.models.find((model) => model.id === binding.model);
    const maxTokens = custom ? customModel?.maxOutputTokens : DEFAULT_MAX_OUTPUT_TOKENS;
    const contextWindow = customModel?.contextWindow ?? shipped?.contextWindow;
    const resolvedBaseURL = resolveBaseURL(row.plugin, row.baseURL, shipped?.baseURL);
    if (!resolvedBaseURL) return undefined;
    return {
      provider: row.plugin,
      baseURL: resolvedBaseURL,
      model: binding.model,
      key,
      effort: binding.effort,
      ...(maxTokens !== undefined ? { maxTokens } : {}),
      ...(contextWindow ? { contextWindow } : {}),
    };
  }

  private deny(request: Request, tenantId: string) {
    return mayChange(this.store, request, tenantId)
      ? undefined
      : refuse(403, "forbidden", "A member of this workspace can read its settings but not change them.");
  }

  mount(router: Router) {
    const store = this.store;
    const read = (scope: string, view: "tenant" | "project" | "personal", projectId?: string) => (tenantId: string) =>
      json(recordView(scopeRecord(store, tenantId, scope), view, projectId));

    router.get(`${SETTINGS_BASE}/tenant`, (_request, params) => read("tenant", "tenant")(requireParam(params, "tenantId")));
    router.post(`${SETTINGS_BASE}/tenant/save`, (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      return this.deny(request, tenantId) ?? saveSettingsRecord(store, request, tenantId, "tenant", "tenant");
    });
    router.get(`${SETTINGS_BASE}/projects/:projectId`, (_request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const projectId = requireParam(params, "projectId");
      return read(`project:${projectId}`, "project", projectId)(tenantId);
    });
    router.post(`${SETTINGS_BASE}/projects/:projectId/save`, (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const projectId = requireParam(params, "projectId");
      return this.deny(request, tenantId) ?? saveSettingsRecord(store, request, tenantId, `project:${projectId}`, "project", projectId);
    });
    router.get(`${SETTINGS_BASE}/me`, (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const person = personOf(store, request);
      if (!person) return refuse(401, "unauthenticated", "Sign in first.");
      return read(`personal:${person.id}`, "personal")(tenantId);
    });
    router.post(`${SETTINGS_BASE}/me/save`, (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const person = personOf(store, request);
      if (!person) return refuse(401, "unauthenticated", "Sign in first.");
      return saveSettingsRecord(store, request, tenantId, `personal:${person.id}`, "personal");
    });
    router.get(`${SETTINGS_BASE}/models`, (_request, params) => json(this.catalog(requireParam(params, "tenantId"))));
    router.get(`${SETTINGS_BASE}/plugins`, (_request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const saved = this.savedPlugins(tenantId);
      const plugins = [...CATALOG.pluginSettings].map(([plugin, settings]) => {
        const row = ownValue(saved, plugin) ?? { value: null, version: 0 };
        return { ...describeSettings(plugin, settings, CATALOG.installed(plugin)?.description), saved: row, invalid: invalidSettings(settings, parsePluginSettingsValue(row.value)) };
      });
      return json({ plugins });
    });
    router.get(`${SETTINGS_BASE}/providers`, (_request, params) => {
      const rows = this.liveRows(requireParam(params, "tenantId"));
      return json({
        providers: MODEL_PROVIDERS.map((entry) => ({
          id: entry.id,
          name: entry.label,
          availability: { state: "configured" },
          secrets: { credential: { set: rows.some((row) => row.plugin === entry.plugin && row.credentialId !== null) } },
        })),
      });
    });
    this.mountCustomProviders(router, SETTINGS_BASE);
  }

  private mountCustomProviders(router: Router, base: string) {
    const store = this.store;
    router.post(`${base}/providers/test`, async (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const blocked = this.deny(request, tenantId);
      if (blocked) return blocked;
      const body = ProviderTest(await readJsonBody(request));
      if (body instanceof type.errors) return refuse(400, "invalid_provider_test", body.summary);
      const secret = "secret" in body ? body.secret : undefined;
      return json({ status: await probeProvider(body.plugin, body.baseURL, secret) });
    });
    router.post(`${base}/custom-providers`, async (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const blocked = this.deny(request, tenantId);
      if (blocked) return blocked;
      const body = CustomProviderCreate(await readJsonBody(request));
      if (body instanceof type.errors) return refuse(400, "invalid_custom_provider", body.summary);
      const id = `custom-${crypto.randomUUID().slice(0, 8)}`;
      const secret = "secret" in body.connection ? body.connection.secret : undefined;
      const keyless = "keyless" in body.connection && body.connection.keyless;
      const catalogId = await this.connect(tenantId, body.name, { api: body.connection.api, baseURL: body.connection.baseURL, secret });
      const created = {
        id,
        name: body.name,
        api: body.connection.api,
        baseURL: body.connection.baseURL,
        keyless,
        catalogId,
        models: body.models,
      };
      customProviders(store, tenantId).push(created);
      this.selectDefaultProfile(tenantId, customProfile(created).id, personOf(store, request)?.id);
      await store.save();
      return json({ id });
    });
    router.post(`${base}/custom-providers/:providerId`, async (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const providerId = requireParam(params, "providerId");
      const blocked = this.deny(request, tenantId);
      if (blocked) return blocked;
      const custom = customProviders(store, tenantId).find((candidate) => candidate.id === providerId);
      if (!custom) return refuse(404, "not_found", "No such provider.");
      const body = CustomProviderUpdate(await readJsonBody(request));
      if (body instanceof type.errors) return refuse(400, "invalid_custom_provider", body.summary);
      custom.name = body.name;
      custom.models = body.models;
      if (body.connection) {
        const previousCatalogId = custom.catalogId;
        const secret = "secret" in body.connection ? body.connection.secret : undefined;
        custom.api = body.connection.api;
        custom.baseURL = body.connection.baseURL;
        custom.keyless = "keyless" in body.connection && body.connection.keyless;
        custom.catalogId = await this.connect(tenantId, body.name, { api: body.connection.api, baseURL: body.connection.baseURL, secret });
        await this.disconnect(tenantId, previousCatalogId);
      }
      await store.save();
      return json({ id: custom.id });
    });
    router.delete(`${base}/custom-providers/:providerId`, async (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const providerId = requireParam(params, "providerId");
      const blocked = this.deny(request, tenantId);
      if (blocked) return blocked;
      const list = customProviders(store, tenantId);
      const index = list.findIndex((candidate) => candidate.id === providerId);
      if (index >= 0) {
        const [removed] = list.splice(index, 1);
        if (removed) await this.disconnect(tenantId, removed.catalogId);
      }
      await store.save();
      return json({ id: providerId });
    });
  }

  private selectDefaultProfile(tenantId: string, profileId: string, userId: string | undefined) {
    setDefaultProfileInScope(this.store, tenantId, "tenant", profileId, (id) => this.isRunnableProfile(tenantId, id));
    if (userId !== undefined) {
      setDefaultProfileInScope(this.store, tenantId, `personal:${userId}`, profileId, (id) =>
        this.isRunnableProfile(tenantId, id, userId),
      );
    }
  }

  private async disconnect(tenantId: string, catalogId: string) {
    const row = this.vault.data.catalog.find((candidate) => candidate.id === catalogId && candidate.tenantId === tenantId);
    if (!row) return;
    this.vault.data.catalog = this.vault.data.catalog.filter((candidate) => candidate !== row);
    if (row.credentialId !== null) {
      this.vault.data.credentials = this.vault.data.credentials.filter(
        (credential) => !(credential.id === row.credentialId && credential.tenantId === tenantId),
      );
    }
    await this.vault.save();
  }

  private async connect(tenantId: string, name: string, connection: { api: CustomApi; baseURL: string; secret?: string }) {
    const credential =
      connection.secret === undefined
        ? null
        : await this.vault.addCredential({ tenantId, providerId: `custom:${name}`, name, type: "api_key", secret: connection.secret });
    const row: CatalogRow = {
      id: crypto.randomUUID(),
      tenantId,
      name,
      plugin: connection.api,
      baseURL: connection.baseURL,
      credentialId: credential?.id ?? null,
      disabled: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.vault.data.catalog.push(row);
    await this.vault.save();
    return row.id;
  }
}
