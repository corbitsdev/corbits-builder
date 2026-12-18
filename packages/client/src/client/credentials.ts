import type { ModelLoginPlugin } from "@corbits-builder/schemas/models";
import {
  PersonServerKeyState,
  PluginSignInStarted,
  PluginSignInState,
  CredentialResponse,
  paginatedSchema,
  serverLabel,
} from "@corbits-builder/schemas/settings";
import { credentialProvider } from "@corbits-builder/plugin";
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
 * 1. `POST /credentials`       — the API key into the vault's encrypted
 *                                 credential slot, pinned to the base URL's
 *                                 origin (tenant-owned, so a catalog model
 *                                 provider may reference it). The hub encrypts
 *                                 it; no response ever carries it.
 * 2. `POST /catalog/providers` — the model provider that binds plugin,
 *                                 base URL and credentialId; this is the row
 *                                 the hub's model catalog lists and deploys
 *                                 resolve.
 *
 * Secret handling: the key exists only in the request body of step 1 and in
 * the caller's transient form state. Responses are credential metadata only
 * (the credential route never returns secret material) and this client never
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
 * A plugin's credentials, through the hub's credential, sign-in and server key routes. A key goes
 * in; nothing that comes back holds a secret.
 */

const Credentials = paginatedSchema(CredentialResponse);

const credentialPath = (tenantId: string, id: string) =>
  `${tenantPath(tenantId)}/credentials/${encodeURIComponent(id)}`;

const serverKeyPath = (tenantId: string, name: string, step: "key" | "bind") =>
  `${tenantPath(tenantId)}/server-keys/${encodeURIComponent(name)}/${step}`;

// A key as the hub saves it: pinned to the origin its plugin declares, sent there as declared.
const keyOf = ({ origin, sends }: ApiKeySending, secret: string) => ({
  origin,
  sends,
  secret,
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
  // A new key in the credential, and the credential active again.
  async function rotate(
    tenantId: string,
    id: string,
    sending: ApiKeySending,
    secret: string,
    signal?: AbortSignal,
  ) {
    await request(
      credentialPath(tenantId, id),
      signal,
      { key: keyOf(sending, secret), status: "active" },
      "PATCH",
    );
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
      const started = (await request(
        `${tenantPath(tenantId)}/oauth-logins`,
        signal,
        {
          provider: plugin,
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
      for (const held of await allPages(
        `${tenantPath(tenantId)}/credentials`,
        Credentials,
        signal,
      ))
        if (held.kind === "ssh" && held.address)
          servers[held.name] = serverLabel(held.address);
      return servers;
    },
    async saveApiKey(tenantId, name, sending, key, signal) {
      const held = await heldCredential(tenantId, name, signal);
      if (held !== undefined) {
        await rotate(tenantId, held.id, sending, key, signal);
        return;
      }
      await request(`${tenantPath(tenantId)}/credentials`, signal, {
        name: credentialProvider(name),
        ...keyOf(sending, key),
      });
    },
    async replaceCredential(tenantId, credentialId, sending, key, signal) {
      await rotate(tenantId, credentialId, sending, key, signal);
    },
    async revokeCredential(tenantId, credentialId, signal) {
      await request(
        credentialPath(tenantId, credentialId),
        signal,
        null,
        "DELETE",
      );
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

      // Tenant-owned (no owner) so the catalog provider accepts it, and pinned to the base URL the
      // connection sends it to.
      const credential = (await request(`${root}/credentials`, signal, {
        name: `${label} ${unique}`,
        origin: baseURL,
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
