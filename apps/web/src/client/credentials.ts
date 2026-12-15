import type { Type } from "arktype";
import {
  CredentialResponse,
  PersonServerKeyState,
  PluginSignInStarted,
  PluginSignInState,
  ProviderResponse,
  paginatedSchema,
  serverLabel,
} from "@corbits-builder/schemas/settings";
import { credentialProvider } from "@corbits-builder/plugin";
import {
  ProductApiError,
  tenantPath,
  type ApiKeySending,
  type ClientDeps,
  type ProductApiClient,
} from "./shared";
import { buildModelCredentialMethods } from "./model-credentials";

const pluginSignInsPath = (tenantId: string) =>
  `${tenantPath(tenantId)}/plugin-sign-ins`;
const Providers = paginatedSchema(ProviderResponse);
const Credentials = paginatedSchema(CredentialResponse);
const SSH_PLUGIN = "ssh";

const credentialPath = (tenantId: string, id: string) =>
  `${tenantPath(tenantId)}/credentials/${encodeURIComponent(id)}`;
const providerPath = (tenantId: string, id: string) =>
  `${tenantPath(tenantId)}/providers/${encodeURIComponent(id)}`;
const serverKeyPath = (tenantId: string, name: string, step: "key" | "bind") =>
  `${tenantPath(tenantId)}/server-keys/${encodeURIComponent(name)}/${step}`;

type ProviderShape = { plugin: string; apiBaseUrl: string };

const apiKeyProvider = ({ origin, sends }: ApiKeySending): ProviderShape => ({
  plugin: sends === "bearer" ? "http" : "http-header",
  apiBaseUrl: origin,
});

function secretOf(sends: ApiKeySending["sends"], key: string): string {
  if (sends === "bearer") return key;
  const material: { header: string; prefix?: string; value: string } = {
    header: sends.header,
    value: key,
  };
  if (sends.prefix !== undefined) material.prefix = sends.prefix;
  return JSON.stringify(material);
}

async function allPages<
  S extends Type<{ data: object[]; nextCursor: string | null }>,
>(
  request: ClientDeps["request"],
  path: string,
  pages: S,
  signal?: AbortSignal,
): Promise<S["infer"]["data"]> {
  const rows: S["infer"]["data"] = [];
  let cursor: string | null = null;
  do {
    let url = path;
    if (cursor !== null) {
      const [base, existing = ""] = path.split("?", 2);
      const params = new URLSearchParams(existing);
      params.set("cursor", cursor);
      url = `${base}?${params.toString()}`;
    }
    const page = pages.assert(await request(url, signal));
    rows.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return rows;
}

async function resolveHeldCredential(
  request: ClientDeps["request"],
  tenantId: string,
  name: string,
  signal?: AbortSignal,
) {
  try {
    const held = CredentialResponse.assert(
      await request(
        `${tenantPath(tenantId)}/credentials/resolve/${encodeURIComponent(credentialProvider(name))}`,
        signal,
      ),
    );
    return held.tenantId === tenantId ? held : undefined;
  } catch (cause) {
    if (cause instanceof ProductApiError && cause.response.status === 404)
      return undefined;
    throw cause;
  }
}

async function syncProvider(
  request: ClientDeps["request"],
  workspace: string,
  name: string,
  shape: ProviderShape,
  signal?: AbortSignal,
): Promise<string> {
  const provider = credentialProvider(name);
  const providers = `${tenantPath(workspace)}/providers`;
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
    await request(providerPath(workspace, existing.id), signal, shape, "PATCH");
  return existing.id;
}

function buildPluginSignInAndServerKeyMethods(
  deps: ClientDeps,
): Pick<
  ProductApiClient,
  | "disconnectPluginSignIn"
  | "startPluginSignIn"
  | "pluginSignIn"
  | "cancelPluginSignIn"
  | "serverKey"
  | "issueServerKey"
  | "connectServerKey"
> {
  const { request } = deps;
  return {
    disconnectPluginSignIn: (tenantId, name, signal) =>
      request(`${pluginSignInsPath(tenantId)}/disconnect`, signal, {
        credential: name,
      }),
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
  };
}

async function revokeHeldCredential(
  request: ClientDeps["request"],
  tenantId: string,
  credentialId: string,
  signal?: AbortSignal,
) {
  const { providerId } = CredentialResponse.assert(
    await request(credentialPath(tenantId, credentialId), signal),
  );
  await request(credentialPath(tenantId, credentialId), signal, null, "DELETE");
  const provider = ProviderResponse.assert(
    await request(providerPath(tenantId, providerId), signal),
  );
  if (provider.plugin !== SSH_PLUGIN || provider.tenantId !== tenantId) return;
  await request(providerPath(tenantId, providerId), signal, null, "DELETE");
}

function buildHeldCredentialMethods(
  deps: ClientDeps,
): Pick<
  ProductApiClient,
  | "heldCredentials"
  | "heldCredential"
  | "heldServers"
  | "saveApiKey"
  | "replaceCredential"
  | "revokeCredential"
> {
  const { request } = deps;
  const rotate = (
    owner: string,
    id: string,
    secret: string,
    signal?: AbortSignal,
  ) =>
    request(
      credentialPath(owner, id),
      signal,
      { secret, status: "active" },
      "PATCH",
    );
  return {
    heldCredentials: (tenantId, signal) =>
      allPages(
        request,
        `${tenantPath(tenantId)}/credentials`,
        Credentials,
        signal,
      ),
    heldCredential: (tenantId, name, signal) =>
      resolveHeldCredential(request, tenantId, name, signal),
    async heldServers(tenantId, signal) {
      const servers: Record<string, string> = {};
      const params = new URLSearchParams({ inherited: "false" });
      const own = await allPages(
        request,
        `${tenantPath(tenantId)}/providers?${params.toString()}`,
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
        request,
        tenants.workspace,
        name,
        apiKeyProvider(sending),
        signal,
      );
      const secret = secretOf(sending.sends, key);
      const held = await resolveHeldCredential(
        request,
        tenants.owner,
        name,
        signal,
      );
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
        request,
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
    revokeCredential: (tenantId, credentialId, signal) =>
      revokeHeldCredential(request, tenantId, credentialId, signal),
  };
}

export function buildCredentialsMethods(deps: ClientDeps) {
  return {
    ...buildModelCredentialMethods(deps),
    ...buildPluginSignInAndServerKeyMethods(deps),
    ...buildHeldCredentialMethods(deps),
  };
}
