import type { ModelLoginPlugin } from "@corbits-builder/schemas/models";
import {
  PersonServerKeyState,
  PluginSignInStarted,
  PluginSignInState,
  serverLabel,
} from "@corbits-builder/schemas/settings";
import { credentialProvider } from "@corbits-builder/plugin";
import {
  CredentialResponse,
  ProviderResponse,
  paginatedSchema,
} from "@intx/types";
import {
  ProductApiError,
  tenantPath,
  type ApiKeySending,
  type ClientDeps,
  type ModelLoginState,
  type ProductApiClient,
} from "./shared";

/**
 * BYOK model credentials, composed from the hub's real endpoints:
 *
 * 1. `POST /providers`         — native provider definition (the credential
 *                                 table's providerId foreign key needs a row;
 *                                 reused by deterministic name, never duplicated).
 * 2. `POST /credentials`       — the API key into the native encrypted
 *                                 credential slot (tenant-owned, so a catalog
 *                                 model provider may reference it). The hub
 *                                 encrypts it; no response ever carries it.
 * 3. `POST /catalog/providers` — the model provider that binds plugin,
 *                                 base URL and credentialId; this is the row
 *                                 the hub's model catalog lists and deploys
 *                                 resolve.
 *
 * Secret handling: the key exists only in the request body of step 2 and in
 * the caller's transient form state. Responses are credential metadata only
 * (the native route never returns secret material) and this client never
 * logs, caches or echoes it.
 */

type ModelProviderView = Readonly<{
  id: string;
  plugin: string;
  disabled: boolean;
}>;

// CODEX_BASE_URL and XAI_OAUTH_PROXY_BASE_URL: the only endpoints these logins' tokens work on.
const LOGIN_BASE_URLS: Record<ModelLoginPlugin, string> = {
  codex: "https://chatgpt.com/backend-api",
  xai: "https://cli-chat-proxy.grok.com/v1",
};

const DEFAULT_BASE_URLS: Record<string, string> = {
  openai: "https://api.openai.com/v1",
  "openai-responses": "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  "google-genai": "https://generativelanguage.googleapis.com/v1beta",
  "openai-compatible": "",
  ...LOGIN_BASE_URLS,
};

const pluginSignInsPath = (tenantId: string) =>
  `${tenantPath(tenantId)}/plugin-sign-ins`;

/*
 * A plugin's credentials, through Interchange's provider and credential routes and the hub's
 * sign-in and server key routes. A key goes in; nothing that comes back holds a secret.
 */

const Providers = paginatedSchema(ProviderResponse);
const Credentials = paginatedSchema(CredentialResponse);

// The Interchange plugin that sends a server key.
const SSH_PLUGIN = "ssh";

const credentialPath = (tenantId: string, id: string) =>
  `${tenantPath(tenantId)}/credentials/${encodeURIComponent(id)}`;

const providerPath = (tenantId: string, id: string) =>
  `${tenantPath(tenantId)}/providers/${encodeURIComponent(id)}`;

const serverKeyPath = (tenantId: string, name: string, step: "key" | "bind") =>
  `${tenantPath(tenantId)}/server-keys/${encodeURIComponent(name)}/${step}`;

function secretOf(sends: ApiKeySending["sends"], key: string): string {
  if (sends === "bearer") return key;
  const material: { header: string; prefix?: string; value: string } = {
    header: sends.header,
    value: key,
  };
  if (sends.prefix !== undefined) material.prefix = sends.prefix;
  return JSON.stringify(material);
}

// How Interchange sends a credential: the plugin and the address it is pinned to.
type ProviderShape = { plugin: string; apiBaseUrl: string };

const apiKeyProvider = ({ origin, sends }: ApiKeySending): ProviderShape => ({
  plugin: sends === "bearer" ? "http" : "http-header",
  apiBaseUrl: origin,
});

function uniqueSuffix(): string {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 12);
}

function parseLoginState(raw: unknown): ModelLoginState {
  const row = (typeof raw === "object" && raw !== null ? raw : {}) as Record<
    string,
    unknown
  >;
  if (row["status"] === "completed" && typeof row["credentialId"] === "string")
    return { status: "completed", credentialId: row["credentialId"] };
  if (row["status"] === "failed")
    return {
      status: "failed",
      message:
        typeof row["message"] === "string"
          ? row["message"]
          : "The sign-in failed.",
    };
  return { status: "pending" };
}

/** A visible model-provider row, shape-checked without echoing unknown fields. */
function parseModelProvider(raw: unknown): ModelProviderView | null {
  if (typeof raw !== "object" || raw === null) return null;
  const row = raw as Record<string, unknown>;
  if (
    typeof row["id"] !== "string" ||
    typeof row["plugin"] !== "string" ||
    typeof row["disabled"] !== "boolean"
  )
    return null;
  return { id: row["id"], plugin: row["plugin"], disabled: row["disabled"] };
}

export function buildCredentialsMethods(
  deps: ClientDeps,
): Pick<
  ProductApiClient,
  | "addModelCredential"
  | "startModelLogin"
  | "modelLogin"
  | "finishModelLogin"
  | "disconnectPluginSignIn"
  | "startPluginSignIn"
  | "pluginSignIn"
  | "cancelPluginSignIn"
  | "heldCredentials"
  | "heldCredential"
  | "heldServers"
  | "saveApiKey"
  | "replaceCredential"
  | "revokeCredential"
  | "serverKey"
  | "issueServerKey"
  | "connectServerKey"
> {
  const { request } = deps;
  // Every row of a listing that comes in pages: the first page at `path`, then each one the page
  // before names by its cursor.
  async function allPages<Row>(
    path: string,
    pages: {
      assert: (body: unknown) => { data: Row[]; nextCursor: string | null };
    },
    signal?: AbortSignal,
  ): Promise<Row[]> {
    const rows: Row[] = [];
    let cursor: string | null = null;
    do {
      const page = pages.assert(
        await request(
          cursor === null
            ? path
            : `${path}${path.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(cursor)}`,
          signal,
        ),
      );
      rows.push(...page.data);
      cursor = page.nextCursor;
    } while (cursor !== null);
    return rows;
  }
  async function heldCredential(
    tenantId: string,
    name: string,
    signal?: AbortSignal,
  ) {
    let resolved: unknown;
    try {
      resolved = await request(
        `${tenantPath(tenantId)}/credentials/resolve/${encodeURIComponent(credentialProvider(name))}`,
        signal,
      );
    } catch (cause) {
      if (cause instanceof ProductApiError && cause.response.status === 404)
        return undefined;
      throw cause;
    }
    const held = CredentialResponse.assert(resolved);
    // Resolution walks up the tenants.
    return held.tenantId === tenantId ? held : undefined;
  }
  // Creates the credential's provider in `workspace`, or updates it to match `shape`, and returns
  // its id.
  async function syncProvider(
    workspace: string,
    name: string,
    shape: ProviderShape,
    signal?: AbortSignal,
  ): Promise<string> {
    // The provider and the credential share a name.
    const provider = credentialProvider(name);
    const providers = `${tenantPath(workspace)}/providers`;
    // The inherited listing is not paged. A provider with this name in this tenant shadows any
    // above it.
    const listed = Providers.assert(await request(providers, signal));
    const existing = listed.data.find(
      (row) => row.name === provider && row.tenantId === workspace,
    );
    if (!existing)
      return ProviderResponse.assert(
        await request(providers, signal, { name: provider, ...shape }),
      ).id;
    if (
      existing.plugin !== shape.plugin ||
      existing.apiBaseUrl !== shape.apiBaseUrl
    )
      await request(
        providerPath(workspace, existing.id),
        signal,
        shape,
        "PATCH",
      );
    return existing.id;
  }
  async function rotate(
    owner: string,
    id: string,
    secret: string,
    signal?: AbortSignal,
  ) {
    await request(
      credentialPath(owner, id),
      signal,
      { secret, status: "active" },
      "PATCH",
    );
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
    const listed = (await request(
      `${root}/providers?inherited=false`,
      signal,
    )) as {
      data?: { id?: unknown; name?: unknown }[];
    };
    const wanted = `byok-${plugin}`;
    const existing = (Array.isArray(listed?.data) ? listed.data : []).find(
      (candidate) => candidate?.name === wanted,
    );
    if (existing && typeof existing.id === "string") return { id: existing.id };
    return (await request(`${root}/providers`, signal, {
      name: wanted,
      plugin,
      ...(baseURL === "" ? {} : { apiBaseUrl: baseURL }),
    })) as { id: string };
  }
  async function modelProviders(tenantId: string, signal?: AbortSignal) {
    const raw = (await request(
      `${tenantPath(tenantId)}/catalog/providers`,
      signal,
    )) as {
      data?: unknown;
    };
    const rows = Array.isArray(raw?.data) ? raw.data : [];
    return rows
      .map(parseModelProvider)
      .filter((row): row is ModelProviderView => row !== null);
  }
  return {
    // Login with ChatGPT / xAI: the hub runs the PKCE login and stores the tokens as a
    // tenant-owned credential. A new credential name per sign-in, because a tenant-owned login
    // never replaces an existing credential.
    async startModelLogin(tenantId, plugin, name, signal) {
      const baseURL = LOGIN_BASE_URLS[plugin];
      const nativeProvider = await ensureNativeProvider(
        tenantId,
        plugin,
        baseURL,
        signal,
      );
      const started = (await request(
        `${tenantPath(tenantId)}/oauth-logins`,
        signal,
        {
          provider: plugin,
          providerId: nativeProvider.id,
          credentialName: `${name} ${uniqueSuffix()}`,
        },
      )) as { loginId?: unknown; authorizeUrl?: unknown };
      if (
        typeof started?.loginId !== "string" ||
        typeof started.authorizeUrl !== "string"
      )
        throw new Error("invalid_model_login_response");
      return { loginId: started.loginId, authorizeUrl: started.authorizeUrl };
    },
    async modelLogin(tenantId, loginId, signal) {
      return parseLoginState(
        await request(
          `${tenantPath(tenantId)}/oauth-logins/${encodeURIComponent(loginId)}`,
          signal,
        ),
      );
    },
    // Points the catalog at the new login: the plugin's earlier model providers are disabled so
    // deploys resolve the one this login backs.
    async finishModelLogin(tenantId, plugin, credentialId, name, signal) {
      const root = tenantPath(tenantId);
      for (const row of await modelProviders(tenantId, signal))
        if (row.plugin === plugin && !row.disabled)
          await request(
            `${root}/catalog/providers/${encodeURIComponent(row.id)}`,
            signal,
            { disabled: true },
            "PATCH",
          );
      const created = (await request(`${root}/catalog/providers`, signal, {
        name: `${name} ${uniqueSuffix()}`,
        plugin,
        baseURL: LOGIN_BASE_URLS[plugin],
        credentialId,
      })) as { id?: unknown };
      if (typeof created?.id !== "string")
        throw new Error("invalid_model_provider_response");
      return { id: created.id };
    },
    disconnectPluginSignIn(tenantId, name, signal) {
      return request(`${pluginSignInsPath(tenantId)}/disconnect`, signal, {
        credential: name,
      });
    },
    async startPluginSignIn(tenantId, name, signal) {
      return PluginSignInStarted.assert(
        await request(pluginSignInsPath(tenantId), signal, {
          credential: name,
        }),
      );
    },
    async pluginSignIn(tenantId, signInId, signal) {
      return PluginSignInState.assert(
        await request(
          `${pluginSignInsPath(tenantId)}/${encodeURIComponent(signInId)}`,
          signal,
        ),
      );
    },
    async cancelPluginSignIn(tenantId, signInId, signal) {
      return PluginSignInState.assert(
        await request(
          `${pluginSignInsPath(tenantId)}/${encodeURIComponent(signInId)}/cancel`,
          signal,
          {},
        ),
      );
    },
    heldCredentials(tenantId, signal) {
      return allPages(
        `${tenantPath(tenantId)}/credentials`,
        Credentials,
        signal,
      );
    },
    heldCredential,
    async heldServers(tenantId, signal) {
      const servers: Record<string, string> = {};
      // The providers the tenant has itself, not inherited ones.
      const own = await allPages(
        `${tenantPath(tenantId)}/providers?inherited=false`,
        Providers,
        signal,
      );
      for (const row of own)
        if (row.plugin === SSH_PLUGIN && row.apiBaseUrl)
          servers[row.id] = serverLabel(row.apiBaseUrl);
      return servers;
    },
    async saveApiKey(tenants, name, sending, key, signal) {
      const providerId = await syncProvider(
        tenants.workspace,
        name,
        apiKeyProvider(sending),
        signal,
      );
      const secret = secretOf(sending.sends, key);
      const held = await heldCredential(tenants.owner, name, signal);
      if (held !== undefined) {
        await rotate(tenants.owner, held.id, secret, signal);
        return;
      }
      await request(`${tenantPath(tenants.owner)}/credentials`, signal, {
        providerId,
        name: credentialProvider(name),
        type: "api_key",
        secret,
      });
    },
    async replaceCredential(tenants, credentialId, name, sending, key, signal) {
      await syncProvider(
        tenants.workspace,
        name,
        apiKeyProvider(sending),
        signal,
      );
      await rotate(
        tenants.owner,
        credentialId,
        secretOf(sending.sends, key),
        signal,
      );
    },
    async revokeCredential(tenantId, credentialId, signal) {
      const { providerId } = CredentialResponse.assert(
        await request(credentialPath(tenantId, credentialId), signal),
      );
      await request(
        credentialPath(tenantId, credentialId),
        signal,
        null,
        "DELETE",
      );
      const provider = ProviderResponse.assert(
        await request(providerPath(tenantId, providerId), signal),
      );
      if (provider.plugin !== SSH_PLUGIN || provider.tenantId !== tenantId)
        return;
      await request(providerPath(tenantId, providerId), signal, null, "DELETE");
    },
    async serverKey(tenantId, name, signal) {
      return PersonServerKeyState.assert(
        await request(serverKeyPath(tenantId, name, "key"), signal),
      );
    },
    async issueServerKey(tenantId, name, ask, signal) {
      return PersonServerKeyState.assert(
        await request(serverKeyPath(tenantId, name, "key"), signal, ask),
      );
    },
    async connectServerKey(tenantId, name, server, signal) {
      return PersonServerKeyState.assert(
        await request(serverKeyPath(tenantId, name, "bind"), signal, server),
      );
    },
    async addModelCredential(tenantId, input, signal) {
      const root = tenantPath(tenantId);
      const unique = uniqueSuffix();
      const label = input.label?.trim() || "Model credential";
      const baseURL = input.baseURL?.trim() || DEFAULT_BASE_URLS[input.plugin];
      if (!baseURL)
        throw new Error(
          `A base URL is required for the ${input.plugin} provider.`,
        );

      const nativeProvider = await ensureNativeProvider(
        tenantId,
        input.plugin,
        baseURL,
        signal,
      );

      // Org-owned (no principalId) so the catalog provider accepts a tenant-owned reference.
      const credential = (await request(`${root}/credentials`, signal, {
        providerId: nativeProvider.id,
        name: `${label} ${unique}`,
        type: "api_key",
        secret: input.secret,
        description: "Added through workspace model credentials",
      })) as { id: string; name: string };

      const modelProvider = (await request(
        `${root}/catalog/providers`,
        signal,
        {
          name: `${label} ${unique}`,
          plugin: input.plugin,
          baseURL,
          credentialId: credential.id,
        },
      )) as { id: string; name: string; credentialId: string | null };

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
    },
  };
}
