import { type } from "arktype";
import {
  allowInsecureRequests,
  calculatePKCECodeChallenge,
  dynamicClientRegistrationRequest,
  genericTokenEndpointRequest,
  None,
} from "oauth4webapi";
import { CallbackError } from "./loopback-callback.ts";

export type OAuthClient = {
  clientId: string;
  authorizeUrl: string;
  tokenUrl: string;
  redirectUri: string;
  scopes: readonly string[];
  extraAuthorizeParams?: Readonly<Record<string, string>>;
  tokenTimeoutMs: number;
};

export type GrantedTokens = {
  access: string;
  refresh?: string;
  expiresAt?: number;
  /** Everything the provider sent, for the fields only one provider has. */
  answer: TokenAnswer;
};

/** A refused or unusable answer. It holds no provider text, so a log may show it. */
export class TokenEndpointError extends Error {
  override readonly name = "TokenEndpointError";
  readonly status: number;
  readonly code: "invalid_grant" | "invalid_response" | "refused";

  constructor(status: number, code: TokenEndpointError["code"]) {
    super(`status ${String(status)} ${code}`);
    this.status = status;
    this.code = code;
  }
}

// The library's own response checks are not used: they refuse an answer with no token_type or with
// status 201, which providers send.
const TokenAnswer = type("string.json.parse").to({
  access_token: "string > 0",
  "expires_in?": "number > 0",
  "refresh_token?": "string",
  "token_type?": /^bearer$/iu,
  "id_token?": "string",
});
export type TokenAnswer = typeof TokenAnswer.infer;
const Registration = type("string.json.parse").to({ client_id: "string > 0" });
const GrantEnded = type("string.json.parse").to({ error: "'invalid_grant'" });

// An ended grant deletes a person's sign-in, so a body that is cut off or garbled never counts as one.
function endsGrant({ status, headers }: Response, body: string): boolean {
  if (status < 400 || status >= 500) return false;
  const plainText = /^text\/plain\b/iu.test(headers.get("content-type") ?? "");
  return (
    (plainText && body === "invalid_grant") ||
    !(GrantEnded(body) instanceof type.errors)
  );
}

async function read<T>(
  response: Response,
  parse: (body: string) => T | type.errors,
): Promise<T> {
  if (!response.ok) {
    let code: TokenEndpointError["code"] = "refused";
    try {
      if (endsGrant(response, await response.text())) code = "invalid_grant";
    } catch {
      // The status alone still says that the provider refused, so a lost body must not hide it.
    }
    throw new TokenEndpointError(response.status, code);
  }
  const answer = parse(await response.text());
  if (answer instanceof type.errors)
    throw new TokenEndpointError(response.status, "invalid_response");
  return answer;
}

function requestOptions(timeoutMs: number) {
  return {
    signal: AbortSignal.timeout(timeoutMs),
    // A plugin's manifest allows plain http only on this machine.
    [allowInsecureRequests]: true,
  };
}

async function requestTokens(
  client: OAuthClient,
  grantType: "authorization_code" | "refresh_token",
  parameters: Record<string, string>,
  now: number,
): Promise<GrantedTokens> {
  const response = await genericTokenEndpointRequest(
    { issuer: client.tokenUrl, token_endpoint: client.tokenUrl },
    { client_id: client.clientId },
    None(),
    grantType,
    parameters,
    requestOptions(client.tokenTimeoutMs),
  );
  const answer = await read(response, TokenAnswer);
  return {
    access: answer.access_token,
    ...(answer.refresh_token?.trim() ? { refresh: answer.refresh_token } : {}),
    ...(answer.expires_in !== undefined
      ? { expiresAt: now + answer.expires_in * 1000 }
      : {}),
    answer,
  };
}

export async function authorizeUrl(
  client: OAuthClient,
  verifier: string,
  state: string,
): Promise<string> {
  const url = new URL(client.authorizeUrl);
  // The standard parameters come last, so no extra one can replace them.
  for (const [name, value] of Object.entries({
    ...client.extraAuthorizeParams,
    response_type: "code",
    client_id: client.clientId,
    redirect_uri: client.redirectUri,
    scope: client.scopes.join(" "),
    code_challenge: await calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
    state,
  }))
    url.searchParams.set(name, value);
  return url.href;
}

export function exchangeCode(
  client: OAuthClient,
  code: string,
  verifier: string,
  now: number,
): Promise<GrantedTokens> {
  return requestTokens(
    client,
    "authorization_code",
    { code, redirect_uri: client.redirectUri, code_verifier: verifier },
    now,
  );
}

/** Renews the tokens, keeping `refresh` when the provider sends no new one. */
export async function refreshTokens(
  client: OAuthClient,
  refresh: string,
  now: number,
): Promise<GrantedTokens & { refresh: string }> {
  const parameters = { refresh_token: refresh };
  const tokens = await requestTokens(client, "refresh_token", parameters, now);
  return { ...tokens, refresh: tokens.refresh ?? refresh };
}

/** Registers a public client at the provider and returns its id. */
export async function registerClient(
  registrationUrl: string,
  client: { name: string; redirectUri: string; scopes: readonly string[] },
): Promise<string> {
  const response = await dynamicClientRegistrationRequest(
    { issuer: registrationUrl, registration_endpoint: registrationUrl },
    {
      client_name: client.name,
      redirect_uris: [client.redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: client.scopes.join(" "),
    },
    requestOptions(10_000),
  );
  return (await read(response, Registration)).client_id;
}

/** What a log may say about a failed sign-in: our own text, or only the name of any other error. */
export function failureOf(error: unknown): string {
  if (error instanceof TokenEndpointError || error instanceof CallbackError)
    return error.message;
  return error instanceof Error ? error.name : "unknown";
}
