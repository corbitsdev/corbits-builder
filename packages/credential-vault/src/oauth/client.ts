// The OAuth 2.0 authorization-code grant with PKCE (RFC 6749, RFC 7636): the authorize URL, the
// token endpoint calls and the mapping of their answer. Nothing a token endpoint says beyond its
// error code is copied into an error, because the rest of its body can carry a secret.
import { createHash, randomBytes } from "node:crypto";

export type FetchLike = typeof fetch;

export type Pkce = { verifier: string; challenge: string; method: "S256" };

export type OAuthClientConfig = {
  clientId: string;
  authorizeUrl: string;
  tokenUrl: string;
  redirectUri: string;
  scopes: readonly string[];
  resource?: string;
  extraAuthorizeParams?: Record<string, string>;
  tokenTimeoutMs: number;
};
export type TokenEndpointConfig = Pick<
  OAuthClientConfig,
  "clientId" | "tokenUrl" | "tokenTimeoutMs" | "resource"
>;

/**
 * A token endpoint's answer, as validated. Fields beyond the standard four are kept as the server
 * sent them: a provider names the signed-in account in its own fields (Slack's `team`, for one).
 */
export type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  id_token?: string;
  readonly [field: string]: unknown;
};

export type BaseTokens = {
  access: string;
  refresh?: string;
  expiresAt?: number;
};

/** The token endpoint answered with a status other than 2xx, or with a redirect. */
export class OAuthTokenEndpointError extends Error {
  readonly status: number;
  /** The OAuth error code (RFC 6749, 5.2), `redirect_refused`, or empty. */
  readonly detail: string;
  constructor(status: number, detail: string) {
    super(`token endpoint answered ${String(status)}`);
    this.name = "OAuthTokenEndpointError";
    this.status = status;
    this.detail = detail;
  }
}

/** The token endpoint answered 2xx with a body that is not a token response. */
export class OAuthTokenResponseSchemaError extends Error {
  constructor() {
    super("token endpoint answered with an unexpected body");
    this.name = "OAuthTokenResponseSchemaError";
  }
}

export class OAuthMissingRefreshTokenError extends Error {
  constructor() {
    super("token endpoint issued no refresh token");
    this.name = "OAuthMissingRefreshTokenError";
  }
}

const base64url = (buffer: Buffer) =>
  buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/** A fresh PKCE verifier (43 characters, within RFC 7636's range) and its S256 challenge. */
export function generatePkce(): Pkce {
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge, method: "S256" };
}

/** An opaque CSRF nonce the redirect must echo back unchanged. */
export function generateState(): string {
  return base64url(randomBytes(32));
}

// Parameters the grant itself sets; a provider's extra parameters never replace them.
const PROTECTED_AUTHORIZE_PARAMS = new Set([
  "response_type",
  "client_id",
  "redirect_uri",
  "scope",
  "code_challenge",
  "code_challenge_method",
  "state",
  "resource",
]);

export function buildAuthorizeUrl(
  config: OAuthClientConfig,
  pkce: Pkce,
  state: string,
): string {
  const url = new URL(config.authorizeUrl);
  for (const [key, value] of Object.entries(config.extraAuthorizeParams ?? {}))
    if (!PROTECTED_AUTHORIZE_PARAMS.has(key)) url.searchParams.set(key, value);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  const scope = config.scopes.filter((item) => item.length > 0).join(" ");
  if (scope.length > 0) url.searchParams.set("scope", scope);
  url.searchParams.set("code_challenge", pkce.challenge);
  url.searchParams.set("code_challenge_method", pkce.method);
  url.searchParams.set("state", state);
  if (config.resource !== undefined)
    url.searchParams.set("resource", config.resource);
  return url.toString();
}

/** A refresh token that can be redeemed: missing, null and blank values are absent. */
export function presentRefreshToken(
  token: string | null | undefined,
): string | undefined {
  if (token === null || token === undefined || token.trim().length === 0)
    return undefined;
  return token;
}

/**
 * The token fields Builder keeps. `previousRefresh` is carried forward when a refresh answer issues
 * no new refresh token, since a server may rotate it or not. `expires_in` is optional (RFC 6749,
 * 5.1); without it no expiry is guessed.
 */
export function baseTokensFromResponse(
  response: TokenResponse,
  now: number,
  previousRefresh: string | undefined,
): BaseTokens {
  const refresh =
    presentRefreshToken(response.refresh_token) ??
    presentRefreshToken(previousRefresh);
  return {
    access: response.access_token,
    ...(refresh === undefined ? {} : { refresh }),
    ...(response.expires_in === undefined
      ? {}
      : { expiresAt: now + response.expires_in * 1000 }),
  };
}

// Validated whole, not just access_token: a malformed expires_in (the string "soon") would compute a
// NaN expiry, which never compares as due, so the token would never be refreshed.
function tokenResponse(payload: unknown): TokenResponse | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const raw = payload as Record<string, unknown>;
  const optionalString = (key: string) =>
    raw[key] === undefined || typeof raw[key] === "string";
  if (
    typeof raw["access_token"] !== "string" ||
    !optionalString("refresh_token") ||
    !optionalString("id_token") ||
    (raw["expires_in"] !== undefined &&
      (typeof raw["expires_in"] !== "number" ||
        !Number.isFinite(raw["expires_in"])))
  )
    return undefined;
  const refresh = presentRefreshToken(
    raw["refresh_token"] as string | undefined,
  );
  const { refresh_token: _given, ...rest } = raw;
  return {
    ...rest,
    access_token: raw["access_token"],
    ...(refresh === undefined ? {} : { refresh_token: refresh }),
    ...(typeof raw["expires_in"] === "number"
      ? { expires_in: raw["expires_in"] }
      : {}),
    ...(typeof raw["id_token"] === "string"
      ? { id_token: raw["id_token"] }
      : {}),
  };
}

// An OAuth error code is a small token (RFC 6749, 5.2). The code is read even from a body too long or
// too broken to parse, and nothing else of the body is kept.
const ERROR_CODE = /^[a-z0-9_]{1,64}$/;
function oauthErrorCode(body: string): string {
  try {
    const parsed: unknown = JSON.parse(body);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "error" in parsed &&
      typeof parsed.error === "string" &&
      ERROR_CODE.test(parsed.error)
    )
      return parsed.error;
  } catch {
    // Falls through to the scan below.
  }
  const code = /"error"\s*:\s*"([a-z0-9_]{1,64})"/.exec(body)?.[1];
  return code ?? "";
}

async function postToken(
  config: TokenEndpointConfig,
  body: URLSearchParams,
  fetchImpl: FetchLike,
): Promise<TokenResponse> {
  // `redirect: "manual"`: the body carries a code or a refresh token, which following a redirect
  // would replay at the Location (RFC 9700). A redirect is a failure and its body is not read.
  const response = await fetchImpl(config.tokenUrl, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
    },
    body: body.toString(),
    redirect: "manual",
    signal: AbortSignal.timeout(config.tokenTimeoutMs),
  });
  if (
    response.type === "opaqueredirect" ||
    response.redirected ||
    (response.status >= 300 && response.status < 400)
  )
    throw new OAuthTokenEndpointError(response.status, "redirect_refused");
  if (!response.ok) {
    let detail = "";
    try {
      detail = oauthErrorCode(await response.text());
    } catch {
      // The status is the error; the body is optional.
    }
    throw new OAuthTokenEndpointError(response.status, detail);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new OAuthTokenResponseSchemaError();
  }
  const parsed = tokenResponse(payload);
  if (parsed === undefined) throw new OAuthTokenResponseSchemaError();
  return parsed;
}

export function exchangeCode(
  config: OAuthClientConfig,
  code: string,
  verifier: string,
  fetchImpl: FetchLike = fetch,
): Promise<TokenResponse> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    code_verifier: verifier,
  });
  if (config.resource !== undefined) body.set("resource", config.resource);
  return postToken(config, body, fetchImpl);
}

export async function refreshTokenRequest(
  config: TokenEndpointConfig,
  refreshToken: string,
  fetchImpl: FetchLike = fetch,
): Promise<TokenResponse> {
  if (presentRefreshToken(refreshToken) === undefined)
    throw new OAuthMissingRefreshTokenError();
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: config.clientId,
  });
  if (config.resource !== undefined) body.set("resource", config.resource);
  return postToken(config, body, fetchImpl);
}
