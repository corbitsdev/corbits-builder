import { type } from "arktype";
import { PluginSettingsList } from "@corbits-builder/schemas/plugin-settings";
import type {
  CustomProviderCreate,
  CustomProviderReceipt,
  CustomProviderUpdate,
  ModelCatalog,
  ModelLoginPlugin,
  ProviderTest,
  ProviderTestResult,
} from "@corbits-builder/schemas/models";
import type {
  PluginCredentials,
  SettingsReceipt,
  SettingsRecord,
  SettingsSave,
} from "@corbits-builder/schemas/settings";
import { apiRequest, tenantPath } from "./transport.ts";
import { workspaceTenantId } from "./auth.ts";

function settingsPath(tenantId: string, projectId?: string) {
  if (!projectId) return `${tenantPath(tenantId)}/settings/tenant`;
  return `${tenantPath(tenantId)}/settings/projects/${encodeURIComponent(projectId)}`;
}

function personalSettingsPath(tenantId: string) {
  return `${tenantPath(tenantId)}/settings/me`;
}

function customProvidersPath(tenantId: string, providerId?: string) {
  const path = `${tenantPath(tenantId)}/settings/custom-providers`;
  if (!providerId) return path;
  return `${path}/${encodeURIComponent(providerId)}`;
}

export function saveSettings(
  tenantId: string,
  projectId: string | undefined,
  input: SettingsSave,
  signal?: AbortSignal,
): Promise<SettingsReceipt> {
  return apiRequest(`${settingsPath(tenantId, projectId)}/save`, signal, input);
}

export async function pluginSettings(
  tenantId: string,
  signal?: AbortSignal,
): Promise<PluginSettingsList> {
  return PluginSettingsList.assert(
    await apiRequest(`${tenantPath(tenantId)}/settings/plugins`, signal),
  );
}

export function pluginCredentials(
  tenantId: string,
  signal?: AbortSignal,
): Promise<PluginCredentials> {
  return apiRequest(
    `${tenantPath(tenantId)}/settings/plugin-credentials`,
    signal,
  );
}

export function modelCatalog(
  tenantId: string,
  signal?: AbortSignal,
): Promise<ModelCatalog> {
  return apiRequest(`${tenantPath(tenantId)}/settings/models`, signal);
}

export function testProvider(
  tenantId: string,
  input: ProviderTest,
  signal?: AbortSignal,
): Promise<ProviderTestResult> {
  return apiRequest(
    `${tenantPath(tenantId)}/settings/providers/test`,
    signal,
    input,
  );
}

export function createCustomProvider(
  tenantId: string,
  input: CustomProviderCreate,
  signal?: AbortSignal,
): Promise<CustomProviderReceipt> {
  return apiRequest(customProvidersPath(tenantId), signal, input);
}

export function updateCustomProvider(
  tenantId: string,
  providerId: string,
  input: CustomProviderUpdate,
  signal?: AbortSignal,
): Promise<CustomProviderReceipt> {
  return apiRequest(customProvidersPath(tenantId, providerId), signal, input);
}

export function removeCustomProvider(
  tenantId: string,
  providerId: string,
  signal?: AbortSignal,
): Promise<CustomProviderReceipt> {
  return apiRequest(
    customProvidersPath(tenantId, providerId),
    signal,
    null,
    "DELETE",
  );
}

export function personalSettings(
  tenantId: string,
  signal?: AbortSignal,
): Promise<SettingsRecord> {
  return apiRequest(personalSettingsPath(tenantId), signal);
}

export function savePersonalSettings(
  tenantId: string,
  input: SettingsSave,
  signal?: AbortSignal,
): Promise<SettingsReceipt> {
  return apiRequest(`${personalSettingsPath(tenantId)}/save`, signal, input);
}

// --- Model credentials and OAuth logins --------------------------------------

const ModelProviderRow = type({
  "+": "delete",
  id: "string",
  plugin: "string",
  disabled: "boolean",
});
type ModelProviderView = Readonly<typeof ModelProviderRow.infer>;

const ModelProviderList = type({ data: "object[]" });
const NativeProviderList = type({
  data: type({ id: "string", name: "string" }).array(),
});
const CompletedLogin = type({
  "+": "delete",
  status: "'completed'",
  credentialId: "string",
  "providerId?": "string",
  "profileId?": "string",
});
const FailedLogin = type({
  "+": "delete",
  status: "'failed'",
  "message?": "string",
});
const FailedLoginStatus = type({ status: "'failed'" });
const ModelLoginStart = type({
  "+": "delete",
  loginId: "string",
  authorizeUrl: "string",
});
const CreatedId = type({ "+": "delete", id: "string" });

// CODEX_BASE_URL and XAI_OAUTH_PROXY_BASE_URL: the only endpoints these logins' tokens work on.
const LOGIN_BASE_URLS: Record<ModelLoginPlugin, string> = {
  codex: "https://chatgpt.com/backend-api",
  xai: "https://cli-chat-proxy.grok.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  huggingface: "https://router.huggingface.co/v1",
};

const SERVER_REGISTERED_LOGINS = new Set<ModelLoginPlugin>([
  "openrouter",
  "huggingface",
]);

const DEFAULT_BASE_URLS: Record<string, string> = {
  openai: "https://api.openai.com/v1",
  "openai-responses": "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  "google-genai": "https://generativelanguage.googleapis.com/v1beta",
  "openai-compatible": "",
  ...LOGIN_BASE_URLS,
};

const INVALID_LOGIN_RESPONSE =
  "The server returned an unexpected sign-in response. Try again.";
const INVALID_PROVIDER_RESPONSE =
  "The server returned an unexpected response while saving the provider. Try again.";

function uniqueSuffix(): string {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 12);
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
}

// Reuse one native provider row per plugin so repeated additions do not multiply provider
// definitions; names are tenant-unique, so the deterministic name is the reuse key.
async function ensureNativeProvider(
  tenantId: string,
  plugin: string,
  baseURL: string,
  signal?: AbortSignal,
): Promise<{ id: string }> {
  const root = tenantPath(tenantId);
  const listed = NativeProviderList(
    await apiRequest(`${root}/providers?inherited=false`, signal),
  );
  const wanted = `byok-${plugin}`;
  if (!(listed instanceof type.errors)) {
    const existing = listed.data.find((candidate) => candidate.name === wanted);
    if (existing) return { id: existing.id };
  }
  return apiRequest<{ id: string }>(`${root}/providers`, signal, {
    name: wanted,
    plugin,
    ...(baseURL === "" ? {} : { apiBaseUrl: baseURL }),
  });
}

async function listModelProviders(
  tenantId: string,
  signal?: AbortSignal,
): Promise<ModelProviderView[]> {
  const listed = ModelProviderList(
    await apiRequest(`${tenantPath(tenantId)}/catalog/providers`, signal),
  );
  if (listed instanceof type.errors) return [];
  const rows: ModelProviderView[] = [];
  for (const candidate of listed.data) {
    const parsed = ModelProviderRow(candidate);
    if (!(parsed instanceof type.errors)) rows.push(parsed);
  }
  return rows;
}

export async function setCredential(
  input: {
    plugin: string;
    secret: string;
    baseURL?: string;
    label?: string;
  },
  signal?: AbortSignal,
) {
  const tenantId = await workspaceTenantId();
  const root = tenantPath(tenantId);
  const unique = uniqueSuffix();
  const label = nonEmpty(input.label) ?? "Model credential";
  const baseURL = nonEmpty(input.baseURL) ?? DEFAULT_BASE_URLS[input.plugin];
  if (!baseURL)
    throw new Error(`A base URL is required for the ${input.plugin} provider.`);
  const nativeProvider = await ensureNativeProvider(
    tenantId,
    input.plugin,
    baseURL,
    signal,
  );
  const credential = await apiRequest<{ id: string; name: string }>(
    `${root}/credentials`,
    signal,
    {
      providerId: nativeProvider.id,
      name: `${label} ${unique}`,
      type: "api_key",
      secret: input.secret,
      description: "Added through workspace model credentials",
    },
  );
  const modelProvider = await apiRequest<{
    id: string;
    name: string;
    credentialId: string | null;
  }>(`${root}/catalog/providers`, signal, {
    name: `${label} ${unique}`,
    plugin: input.plugin,
    baseURL,
    credentialId: credential.id,
  });
  return {
    provider: {
      id: nativeProvider.id,
      name: `byok-${input.plugin}`,
      plugin: input.plugin,
      baseURL,
    },
    credential: { id: credential.id, name: credential.name },
    modelProvider: {
      id: modelProvider.id,
      name: modelProvider.name,
      credentialId: modelProvider.credentialId,
    },
  };
}

export type ModelLogin = Readonly<{ loginId: string; authorizeUrl: string }>;
export type ModelLoginState = Readonly<
  | { status: "pending" }
  | {
      status: "completed";
      credentialId: string;
      providerId?: string;
      profileId?: string;
    }
  | { status: "failed"; message: string }
>;

export async function startModelLogin(
  tenantId: string,
  plugin: ModelLoginPlugin,
  name: string,
  signal?: AbortSignal,
): Promise<ModelLogin> {
  const payload: Record<string, string> = {
    provider: plugin,
    credentialName: SERVER_REGISTERED_LOGINS.has(plugin)
      ? name
      : `${name} ${uniqueSuffix()}`,
  };
  if (!SERVER_REGISTERED_LOGINS.has(plugin)) {
    const nativeProvider = await ensureNativeProvider(
      tenantId,
      plugin,
      LOGIN_BASE_URLS[plugin],
      signal,
    );
    payload.providerId = nativeProvider.id;
  }
  const started = ModelLoginStart(
    await apiRequest(`${tenantPath(tenantId)}/oauth-logins`, signal, payload),
  );
  if (started instanceof type.errors) throw new Error(INVALID_LOGIN_RESPONSE);
  return started;
}

export async function modelLogin(
  tenantId: string,
  loginId: string,
  signal?: AbortSignal,
): Promise<ModelLoginState> {
  const raw = await apiRequest(
    `${tenantPath(tenantId)}/oauth-logins/${encodeURIComponent(loginId)}`,
    signal,
  );
  const completed = CompletedLogin(raw);
  if (!(completed instanceof type.errors)) return completed;
  const failed = FailedLogin(raw);
  if (!(failed instanceof type.errors)) {
    return {
      status: "failed",
      message: failed.message ?? "The sign-in failed.",
    };
  }
  if (!(FailedLoginStatus(raw) instanceof type.errors)) {
    return { status: "failed", message: "The sign-in failed." };
  }
  return { status: "pending" };
}

export async function finishModelLogin(
  tenantId: string,
  plugin: ModelLoginPlugin,
  credentialId: string,
  name: string,
  signal?: AbortSignal,
): Promise<{ id: string }> {
  const root = tenantPath(tenantId);
  for (const row of await listModelProviders(tenantId, signal))
    if (row.plugin === plugin && !row.disabled)
      await apiRequest(
        `${root}/catalog/providers/${encodeURIComponent(row.id)}`,
        signal,
        { disabled: true },
        "PATCH",
      );
  const created = CreatedId(
    await apiRequest(`${root}/catalog/providers`, signal, {
      name: `${name} ${uniqueSuffix()}`,
      plugin,
      baseURL: LOGIN_BASE_URLS[plugin],
      credentialId,
    }),
  );
  if (created instanceof type.errors)
    throw new Error(INVALID_PROVIDER_RESPONSE);
  return created;
}
