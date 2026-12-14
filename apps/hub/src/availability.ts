import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import type { Vault } from "@corbits-builder/credential-vault";
import { getLogger } from "@corbits-builder/log";
import {
  enabledConnections,
  pinnedOrigin,
  type ModelConnection,
} from "./credentials/model-providers.ts";
import type { Database } from "./db/index.ts";
import { tenantRefusal } from "./http/refusal.ts";
import { security } from "./http/route-parts.ts";
import { requestContext } from "./middleware/correlation.ts";
import { requestErrorMetadata } from "./request-error.ts";
import {
  actorOf,
  allows,
  tenantChainIds,
  type AccessEnv,
} from "./access/index.ts";

export type AvailabilityState =
  | "connected"
  | "unconfigured"
  | "unavailable"
  | "refused";
const log = getLogger(["corbits-builder", "availability"]);

// These are wire-protocol probes, not a provider or model registry: which connection, at which
// address, with which key, comes from the tenant's model connections.
function probeRequest(
  plugin: string,
  baseURL: string,
  secret: string | undefined,
) {
  const url = new URL(baseURL);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return null;
  const headers = new Headers({ accept: "application/json" });
  switch (plugin) {
    case "openai":
    case "openai-responses":
    case "openai-compatible":
      url.pathname = `${url.pathname.replace(/\/$/, "")}/models`;
      if (secret !== undefined)
        headers.set("authorization", `Bearer ${secret}`);
      break;
    case "anthropic":
      url.pathname = `${url.pathname.replace(/\/$/, "")}/v1/models`;
      if (secret !== undefined) headers.set("x-api-key", secret);
      headers.set("anthropic-version", "2023-06-01");
      break;
    case "google-genai":
      url.pathname = `${url.pathname.replace(/\/$/, "")}/v1beta/models`;
      if (secret !== undefined) headers.set("x-goog-api-key", secret);
      break;
    default:
      return null;
  }
  const correlationId = requestContext.getStore()?.["correlationId"];
  if (typeof correlationId === "string")
    headers.set("x-correlation-id", correlationId);
  return { url, headers };
}

async function validModelList(
  response: Response,
  plugin: string,
): Promise<boolean> {
  if (!response.headers.get("content-type")?.includes("application/json"))
    return false;
  if (!response.body) return false;
  const reader = response.body.getReader();
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 1_000_000) return false;
      chunks.push(value);
    }
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString());
    if (!body || typeof body !== "object") return false;
    const field = plugin === "google-genai" ? "models" : "data";
    return Array.isArray((body as Record<string, unknown>)[field]);
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Whether a connection's model list answers its key: what a person sees as its status. */
export function createAvailabilityProbe(vault: Vault) {
  return async (connection: ModelConnection): Promise<AvailabilityState> => {
    if (!connection.credentialId) return "unavailable";
    const stored = await vault.get(connection.credentialId);
    if (!stored) return "unconfigured";
    if (
      stored.status !== "active" ||
      (stored.expiresAt && stored.expiresAt <= new Date())
    )
      return "refused";
    // A login's token was issued by the provider's token endpoint and the refresher renews it;
    // these backends expose no model list to probe it against.
    if (stored.kind === "oauth") return "connected";
    if (stored.kind !== "api-key") return "unavailable";
    // Decryption and database failures propagate as a correlated 500, not a false assertion that
    // the remote service refused a request that was never sent.
    const material = await vault.material(stored.id);
    if (material.kind !== "api-key") return "unavailable";
    // A key with no recorded origin reaches nowhere, so its probe sends nothing.
    const origin = pinnedOrigin(stored);
    if (origin === undefined) return "refused";
    return probeKey(
      connection.plugin,
      connection.baseURL,
      material.value,
      origin,
    );
  };
}

/**
 * One model-list call with this key, or with none for a keyless server; `origin`, when given, is
 * the only origin the key may reach.
 */
export async function probeKey(
  plugin: string,
  baseURL: string,
  secret: string | undefined,
  origin?: string,
): Promise<AvailabilityState> {
  let request;
  try {
    request = probeRequest(plugin, baseURL, secret);
  } catch {
    return "unavailable";
  }
  if (!request) return "unavailable";
  if (origin !== undefined && request.url.origin !== new URL(origin).origin)
    return "refused";
  let response: Response | undefined;
  try {
    response = await fetch(request.url, {
      headers: request.headers,
      redirect: "manual",
      signal: AbortSignal.timeout(3_000),
    });
    if (response.status === 401 || response.status === 403) return "refused";
    if (!response.ok) return "unavailable";
    return (await validModelList(response, plugin))
      ? "connected"
      : "unavailable";
  } catch (error) {
    // Never expose exception strings, provider bodies or URLs. No retries,
    // redirect following or alternate endpoint selection occurs in this probe.
    log.debug("Provider availability probe for {plugin} failed", {
      plugin,
      ...requestErrorMetadata(error),
    });
    return "unavailable";
  } finally {
    await response?.body?.cancel().catch(() => undefined);
  }
}

export function createAvailabilityRoutes(deps: {
  db: Database["db"];
  vault: Vault;
}) {
  const app = new Hono<AccessEnv>();
  const probe = createAvailabilityProbe(deps.vault);
  app.get(
    "/models/:providerId",
    describeRoute({
      tags: ["Availability"],
      operationId: "modelProviderAvailability",
      security,
      description:
        "Probes only the requested visible native model provider. Connected means its model-list API responded, not that inference or workflow execution is qualified. No redirects or fallback. Unsupported probe protocols return unavailable.",
      parameters: ["tenantId", "providerId"].map((name) => ({
        name,
        in: "path" as const,
        required: true,
        schema: { type: "string" },
      })),
      responses: {
        200: {
          description: "Nonsecret provider status",
          content: {
            "application/json": {
              schema: {
                type: "object",
                additionalProperties: false,
                required: ["provider", "state"],
                properties: {
                  provider: { type: "string" },
                  state: {
                    type: "string",
                    enum: [
                      "connected",
                      "unconfigured",
                      "unavailable",
                      "refused",
                    ],
                  },
                },
              },
            },
          },
        },
        401: { description: "Authentication required" },
        403: {
          description:
            "Active principal and model-provider read grant required",
        },
        404: { description: "Tenant not found" },
        500: {
          description:
            "Local setup failure; correlation ID in response header and body",
        },
      },
    }),
    async (c) => {
      c.header("cache-control", "no-store");
      const provider = c.req.param("providerId") ?? "";
      const actor = actorOf(c);
      if (!allows(c.get("grants"), `model-provider:${provider}`, "read"))
        return tenantRefusal(c, 403, "forbidden", "Not allowed");
      const connection = (
        await enabledConnections(
          deps.db,
          await tenantChainIds(deps.db, actor.tenantId),
        )
      ).find(({ id }) => id === provider);
      const state = connection ? await probe(connection) : "unconfigured";
      log.info("Provider availability {provider} {state}", { provider, state });
      return c.json({ provider, state });
    },
  );
  return app;
}
