import { type, type Type } from "arktype";
import {
  CredentialResponse,
  PersonServerKeyState,
  PluginSignInStarted,
  PluginSignInState,
  ProviderResponse,
  paginatedSchema,
  serverLabel,
  type PluginSignInDisconnected,
} from "@corbits-builder/schemas/settings";
import { credentialProvider } from "@corbits-builder/plugin";
import type { Credentials } from "@corbits-builder/plugin-ui/screen";
import {
  apiRequest,
  ProductApiError,
  refusalBody,
  tenantPath,
} from "./transport.ts";
import { parseRefusal, type ApiKeySending } from "./types.ts";

const Providers = paginatedSchema(ProviderResponse);
const CredentialsPage = paginatedSchema(CredentialResponse);
const SSH_PLUGIN = "ssh";

const pluginSignInsPath = (tenantId: string) =>
  `${tenantPath(tenantId)}/plugin-sign-ins`;
const credentialPath = (tenantId: string, id: string) =>
  `${tenantPath(tenantId)}/credentials/${encodeURIComponent(id)}`;
const providerPath = (tenantId: string, id: string) =>
  `${tenantPath(tenantId)}/providers/${encodeURIComponent(id)}`;
const serverKeyPath = (tenantId: string, name: string, step: "key" | "bind") =>
  `${tenantPath(tenantId)}/server-keys/${encodeURIComponent(name)}/${step}`;

type ProviderShape = { plugin: string; apiBaseUrl: string };
type KeyOwner = { owner: string; workspace: string };

const OAuthMetadata = type({
  "account?": "string",
  "accountId?": "string",
});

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

/** A refused credential call as the plugins' forms and the Secrets tab read it: an error whose
 * message is only the refusal's code, or its status when the body names none. */
async function refused(cause: unknown): Promise<unknown> {
  if (!(cause instanceof ProductApiError)) return cause;
  const { code } = parseRefusal(await refusalBody(cause));
  return new Error(code ?? String(cause.response.status));
}

async function coded<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (cause) {
    throw await refused(cause);
  }
}

async function allPages<
  S extends Type<{ data: object[]; nextCursor: string | null }>,
>(path: string, pages: S, signal?: AbortSignal): Promise<S["infer"]["data"]> {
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
    const page = pages.assert(await apiRequest(url, signal));
    rows.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return rows;
}

async function resolveHeldCredential(
  tenantId: string,
  name: string,
  signal?: AbortSignal,
) {
  try {
    const held = CredentialResponse.assert(
      await apiRequest(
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
  workspace: string,
  name: string,
  shape: ProviderShape,
  signal?: AbortSignal,
): Promise<string> {
  const provider = credentialProvider(name);
  const providers = `${tenantPath(workspace)}/providers`;
  const listed = Providers.assert(await apiRequest(providers, signal));
  const existing = listed.data.find(
    (row) => row.name === provider && row.tenantId === workspace,
  );
  if (!existing)
    return ProviderResponse.assert(
      await apiRequest(providers, signal, { name: provider, ...shape }),
    ).id;
  if (
    existing.plugin !== shape.plugin ||
    existing.apiBaseUrl !== shape.apiBaseUrl
  )
    await apiRequest(
      providerPath(workspace, existing.id),
      signal,
      shape,
      "PATCH",
    );
  return existing.id;
}

const rotateCredential = (
  owner: string,
  id: string,
  secret: string,
  signal?: AbortSignal,
) =>
  apiRequest(
    credentialPath(owner, id),
    signal,
    { secret, status: "active" },
    "PATCH",
  );

/** Every credential the tenant has itself, without secrets. */
export function heldCredentials(tenantId: string, signal?: AbortSignal) {
  return coded(
    allPages(`${tenantPath(tenantId)}/credentials`, CredentialsPage, signal),
  );
}

export function heldServers(
  tenantId: string,
  signal?: AbortSignal,
): Promise<Record<string, string>> {
  return coded(
    (async () => {
      const servers: Record<string, string> = {};
      const params = new URLSearchParams({ inherited: "false" });
      const own = await allPages(
        `${tenantPath(tenantId)}/providers?${params.toString()}`,
        Providers,
        signal,
      );
      for (const row of own)
        if (row.plugin === SSH_PLUGIN && row.apiBaseUrl)
          servers[row.id] = serverLabel(row.apiBaseUrl);
      return servers;
    })(),
  );
}

export function replaceCredential(
  tenants: KeyOwner,
  credentialId: string,
  name: string,
  sending: ApiKeySending,
  key: string,
  signal?: AbortSignal,
): Promise<void> {
  return coded(
    (async () => {
      await syncProvider(
        tenants.workspace,
        name,
        apiKeyProvider(sending),
        signal,
      );
      await rotateCredential(
        tenants.owner,
        credentialId,
        secretOf(sending.sends, key),
        signal,
      );
    })(),
  );
}

export function revokeCredential(
  tenantId: string,
  credentialId: string,
  signal?: AbortSignal,
): Promise<void> {
  return coded(
    (async () => {
      const { providerId } = CredentialResponse.assert(
        await apiRequest(credentialPath(tenantId, credentialId), signal),
      );
      await apiRequest(
        credentialPath(tenantId, credentialId),
        signal,
        null,
        "DELETE",
      );
      const provider = ProviderResponse.assert(
        await apiRequest(providerPath(tenantId, providerId), signal),
      );
      if (provider.plugin !== SSH_PLUGIN || provider.tenantId !== tenantId)
        return;
      await apiRequest(
        providerPath(tenantId, providerId),
        signal,
        null,
        "DELETE",
      );
    })(),
  );
}

export function disconnectPluginSignIn(
  tenantId: string,
  name: string,
  signal?: AbortSignal,
): Promise<PluginSignInDisconnected> {
  return apiRequest(`${pluginSignInsPath(tenantId)}/disconnect`, signal, {
    credential: name,
  });
}

/** The host's `credentials` supply for a screen in the project `project` of the workspace
 * `workspace`. */
export function screenCredentials(tenants: {
  project: string;
  workspace: string;
}): Credentials {
  const { project, workspace } = tenants;
  return {
    apiKey: {
      save: (scope, name, sending, key) =>
        coded(
          (async () => {
            const owner = tenants[scope];
            const providerId = await syncProvider(
              workspace,
              name,
              apiKeyProvider(sending),
            );
            const secret = secretOf(sending.sends, key);
            const held = await resolveHeldCredential(owner, name);
            if (held !== undefined) {
              await rotateCredential(owner, held.id, secret);
              return;
            }
            await apiRequest(`${tenantPath(owner)}/credentials`, undefined, {
              providerId,
              name: credentialProvider(name),
              type: "api_key",
              secret,
            });
          })(),
        ),
    },
    signIn: {
      saved: async (name) => {
        const held = await coded(resolveHeldCredential(project, name));
        if (held?.type !== "oauth_token") return undefined;
        const metadata = OAuthMetadata.allows(held.metadata)
          ? held.metadata
          : undefined;
        return {
          account: metadata?.account,
          accountId: metadata?.accountId,
          signedOut: held.status !== "active",
        };
      },
      start: (name) =>
        coded(
          (async () =>
            PluginSignInStarted.assert(
              await apiRequest(pluginSignInsPath(project), undefined, {
                credential: name,
              }),
            ))(),
        ),
      status: (id) =>
        coded(
          (async () =>
            PluginSignInState.assert(
              await apiRequest(
                `${pluginSignInsPath(project)}/${encodeURIComponent(id)}`,
              ),
            ))(),
        ),
      cancel: (id) =>
        coded(
          (async () =>
            PluginSignInState.assert(
              await apiRequest(
                `${pluginSignInsPath(project)}/${encodeURIComponent(id)}/cancel`,
                undefined,
                {},
              ),
            ))(),
        ),
      disconnect: (name) => coded(disconnectPluginSignIn(project, name)),
    },
    serverKey: {
      held: async (name) => {
        try {
          return PersonServerKeyState.assert(
            await apiRequest(serverKeyPath(project, name, "key")),
          );
        } catch (cause) {
          const refusal = await refused(cause);
          // No key was ever issued: there is nothing to show, which is not a fault.
          if (
            cause instanceof ProductApiError &&
            cause.response.status === 404 &&
            refusal instanceof Error &&
            refusal.message === "server_key_not_issued"
          )
            return undefined;
          throw refusal;
        }
      },
      issue: (name, ask = {}) =>
        coded(
          (async () =>
            PersonServerKeyState.assert(
              await apiRequest(
                serverKeyPath(project, name, "key"),
                undefined,
                ask,
              ),
            ))(),
        ),
      connect: (name, server) =>
        coded(
          (async () =>
            PersonServerKeyState.assert(
              await apiRequest(
                serverKeyPath(project, name, "bind"),
                undefined,
                server,
              ),
            ))(),
        ),
    },
  };
}
