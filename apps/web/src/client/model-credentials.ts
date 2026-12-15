import { type } from "arktype";
import type { ModelLoginPlugin } from "@corbits-builder/schemas/models";
import { tenantPath, type ClientDeps, type ProductApiClient } from "./shared";

const ModelProviderRow = type({
  "+": "delete",
  id: "string",
  plugin: "string",
  disabled: "boolean",
});
type ModelProviderView = Readonly<typeof ModelProviderRow.infer>;

const ModelProviderList = type({
  data: "object[]",
});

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

const FailedLoginStatus = type({
  status: "'failed'",
});

const ModelLoginStart = type({
  "+": "delete",
  loginId: "string",
  authorizeUrl: "string",
});

const CreatedId = type({
  "+": "delete",
  id: "string",
});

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

function uniqueSuffix(): string {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 12);
}

// Reuse one native provider row per plugin so repeated additions do not multiply provider
// definitions; names are tenant-unique, so the deterministic name is the reuse key.
async function ensureNativeProvider(
  request: ClientDeps["request"],
  tenantId: string,
  plugin: string,
  baseURL: string,
  signal?: AbortSignal,
): Promise<{ id: string }> {
  const root = tenantPath(tenantId);
  const listed = NativeProviderList(
    await request(`${root}/providers?inherited=false`, signal),
  );
  const wanted = `byok-${plugin}`;
  if (!(listed instanceof type.errors)) {
    const existing = listed.data.find((candidate) => candidate.name === wanted);
    if (existing) return { id: existing.id };
  }
  return request<{ id: string }>(`${root}/providers`, signal, {
    name: wanted,
    plugin,
    ...(baseURL === "" ? {} : { apiBaseUrl: baseURL }),
  });
}

async function listModelProviders(
  request: ClientDeps["request"],
  tenantId: string,
  signal?: AbortSignal,
): Promise<ModelProviderView[]> {
  const listed = ModelProviderList(
    await request(`${tenantPath(tenantId)}/catalog/providers`, signal),
  );
  if (listed instanceof type.errors) return [];
  const rows: ModelProviderView[] = [];
  for (const candidate of listed.data) {
    const parsed = ModelProviderRow(candidate);
    if (!(parsed instanceof type.errors)) rows.push(parsed);
  }
  return rows;
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
}

async function createModelCredential(
  request: ClientDeps["request"],
  tenantId: string,
  input: Parameters<ProductApiClient["addModelCredential"]>[1],
  signal?: AbortSignal,
) {
  const root = tenantPath(tenantId);
  const unique = uniqueSuffix();
  const label = nonEmpty(input.label) ?? "Model credential";
  const baseURL = nonEmpty(input.baseURL) ?? DEFAULT_BASE_URLS[input.plugin];
  if (!baseURL)
    throw new Error(`A base URL is required for the ${input.plugin} provider.`);
  const nativeProvider = await ensureNativeProvider(
    request,
    tenantId,
    input.plugin,
    baseURL,
    signal,
  );
  const credential = await request<{ id: string; name: string }>(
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
  const modelProvider = await request<{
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

const INVALID_LOGIN_RESPONSE =
  "The server returned an unexpected sign-in response. Try again.";
const INVALID_PROVIDER_RESPONSE =
  "The server returned an unexpected response while saving the provider. Try again.";

export function buildModelCredentialMethods(
  deps: ClientDeps,
): Pick<
  ProductApiClient,
  "addModelCredential" | "startModelLogin" | "modelLogin" | "finishModelLogin"
> {
  const { request } = deps;
  return {
    async startModelLogin(tenantId, plugin, name, signal) {
      const payload: Record<string, string> = {
        provider: plugin,
        credentialName: SERVER_REGISTERED_LOGINS.has(plugin)
          ? name
          : `${name} ${uniqueSuffix()}`,
      };
      if (!SERVER_REGISTERED_LOGINS.has(plugin)) {
        const nativeProvider = await ensureNativeProvider(
          request,
          tenantId,
          plugin,
          LOGIN_BASE_URLS[plugin],
          signal,
        );
        payload.providerId = nativeProvider.id;
      }
      const started = ModelLoginStart(
        await request(`${tenantPath(tenantId)}/oauth-logins`, signal, payload),
      );
      if (started instanceof type.errors)
        throw new Error(INVALID_LOGIN_RESPONSE);
      return started;
    },
    async modelLogin(tenantId, loginId, signal) {
      const raw = await request(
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
    },
    async finishModelLogin(tenantId, plugin, credentialId, name, signal) {
      const root = tenantPath(tenantId);
      for (const row of await listModelProviders(request, tenantId, signal))
        if (row.plugin === plugin && !row.disabled)
          await request(
            `${root}/catalog/providers/${encodeURIComponent(row.id)}`,
            signal,
            { disabled: true },
            "PATCH",
          );
      const created = CreatedId(
        await request(`${root}/catalog/providers`, signal, {
          name: `${name} ${uniqueSuffix()}`,
          plugin,
          baseURL: LOGIN_BASE_URLS[plugin],
          credentialId,
        }),
      );
      if (created instanceof type.errors)
        throw new Error(INVALID_PROVIDER_RESPONSE);
      return created;
    },
    addModelCredential: (tenantId, input, signal) =>
      createModelCredential(request, tenantId, input, signal),
  };
}
