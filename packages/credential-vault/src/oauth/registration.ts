// Dynamic client registration (RFC 7591) as an MCP authorization server takes it: a public client
// (no client secret) that signs people in with PKCE.
import type { FetchLike } from "./client.ts";

export type RegisterMcpClientOptions = {
  registrationEndpoint: string;
  redirectUris: readonly string[];
  clientName: string;
  grantTypesSupported?: readonly string[];
  scope?: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
};
export type McpClientRegistration = {
  clientId: string;
  grantTypes: string[];
  scope?: string;
};

/**
 * The registration failed. The message names the endpoint's status only: a registration endpoint's
 * body is the provider's words and is not passed on.
 */
export class OAuthRegistrationError extends Error {
  constructor(detail: string) {
    super(`client registration failed: ${detail}`);
    this.name = "OAuthRegistrationError";
  }
}

const DEFAULT_TIMEOUT_MS = 10_000;

function stringList(value: unknown): string[] | undefined {
  return Array.isArray(value) &&
    value.every((item): item is string => typeof item === "string")
    ? value
    : undefined;
}

/** Dynamic client registration with an MCP authorization server. */
export async function registerMcpClient(
  options: RegisterMcpClientOptions,
): Promise<McpClientRegistration> {
  const fetchImpl = options.fetchImpl ?? fetch;
  // A refresh token is asked for unless the server says it issues none.
  const requested =
    options.grantTypesSupported === undefined ||
    options.grantTypesSupported.includes("refresh_token")
      ? ["authorization_code", "refresh_token"]
      : ["authorization_code"];
  let response: Response;
  try {
    response = await fetchImpl(options.registrationEndpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        client_name: options.clientName,
        redirect_uris: [...options.redirectUris],
        grant_types: requested,
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        ...(options.scope === undefined ? {} : { scope: options.scope }),
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch {
    throw new OAuthRegistrationError("the request did not complete");
  }
  if (!response.ok)
    throw new OAuthRegistrationError(`status ${String(response.status)}`);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new OAuthRegistrationError("the answer is not JSON");
  }
  const raw = (
    typeof payload === "object" && payload !== null ? payload : {}
  ) as Record<string, unknown>;
  const clientId = raw["client_id"];
  const grantTypes =
    raw["grant_types"] === undefined
      ? requested
      : stringList(raw["grant_types"]);
  const scope = raw["scope"] === undefined ? options.scope : raw["scope"];
  if (
    typeof clientId !== "string" ||
    clientId.length === 0 ||
    grantTypes === undefined ||
    (scope !== undefined && typeof scope !== "string")
  )
    throw new OAuthRegistrationError("the answer is malformed");
  // A server may narrow what was asked for; what it echoes back is what was granted.
  return {
    clientId,
    grantTypes,
    ...(scope === undefined ? {} : { scope }),
  };
}
