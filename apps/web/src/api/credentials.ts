import { type } from "arktype";
import { ProductApiError, type ApiKeySending } from "../client/index.ts";
import type { Credentials } from "@corbits-builder/plugin-ui/screen";
import { productClient, refusalBody } from "./transport.ts";
import { parseRefusal } from "./types.ts";
import { workspaceTenantId } from "./auth.ts";

export async function setCredential(input: {
  plugin: string;
  secret: string;
  baseURL?: string;
  label?: string;
}) {
  const tenantId = await workspaceTenantId();
  return productClient().addModelCredential(tenantId, input);
}

const OAuthMetadata = type({
  "account?": "string",
  "accountId?": "string",
});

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

/** Every credential the tenant has itself, without secrets. */
export const heldCredentials = (tenant: string) =>
  coded(productClient().heldCredentials(tenant));

export const heldServers = (tenant: string) =>
  coded(productClient().heldServers(tenant));

export const replaceCredential = (
  tenants: { owner: string; workspace: string },
  id: string,
  name: string,
  sending: ApiKeySending,
  key: string,
) => coded(productClient().replaceCredential(tenants, id, name, sending, key));

export const revokeCredential = (tenant: string, id: string) =>
  coded(productClient().revokeCredential(tenant, id));

/** The host's `credentials` supply for a screen in the project `project` of the workspace
 * `workspace`. */
export function screenCredentials(tenants: {
  project: string;
  workspace: string;
}): Credentials {
  const client = productClient();
  const { project, workspace } = tenants;
  return {
    apiKey: {
      save: (scope, name, sending, key) =>
        coded(
          client.saveApiKey(
            { owner: tenants[scope], workspace },
            name,
            sending,
            key,
          ),
        ),
    },
    signIn: {
      saved: async (name) => {
        const held = await coded(client.heldCredential(project, name));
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
      start: (name) => coded(client.startPluginSignIn(project, name)),
      status: (id) => coded(client.pluginSignIn(project, id)),
      cancel: (id) => coded(client.cancelPluginSignIn(project, id)),
      disconnect: (name) => coded(client.disconnectPluginSignIn(project, name)),
    },
    serverKey: {
      held: async (name) => {
        try {
          return await client.serverKey(project, name);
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
        coded(client.issueServerKey(project, name, ask)),
      connect: (name, server) =>
        coded(client.connectServerKey(project, name, server)),
    },
  };
}
