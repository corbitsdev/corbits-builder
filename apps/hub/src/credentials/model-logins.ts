/**
 * Signing in to a model provider with a subscription instead of an API key: ChatGPT (Codex) and
 * xAI (Grok). The client ids, addresses and scopes are the providers' public command-line
 * clients', whose fixed loopback redirects the providers accept for those ids only. The tokens
 * become a tenant-owned credential, the only kind a model connection may run on, and the account
 * each backend wants named on every request is kept as the credential's account id.
 */
import { type } from "arktype";
import { Hono } from "hono";
import type {
  CredentialCipher,
  VaultDb,
} from "@corbits-builder/credential-vault";
import {
  baseTokensFromResponse,
  exchangeCode,
  mountOAuthLogin,
  refreshTokenRequest,
  type BaseTokens,
  type OAuthClientConfig,
  type OAuthLoginProviders,
  type TokenResponse,
} from "@corbits-builder/credential-vault/oauth";
import { getLogger } from "@corbits-builder/log";
import { actorOf, requireGrant, type AccessEnv } from "../access/index.ts";

const log = getLogger(["corbits-builder", "oauth-login"]);

type FetchLike = typeof fetch;

// A token's claim becomes a request header value; CR, LF or NUL would split or truncate it.
const headerSafe = (value: string | undefined) =>
  value === undefined || /[\r\n\0]/.test(value) ? undefined : value;

/** The claims of a JWT, read without verifying it: it labels an account, it authorizes nothing. */
function claimsOf(jwt: string | undefined): unknown {
  const payload = jwt?.split(".")[1];
  if (payload === undefined) return undefined;
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
}

/** The plugin of the ChatGPT login, as model connections and profiles name it. */
export const CODEX_PLUGIN = "codex";
/** The plugin of the xAI login. */
export const XAI_PLUGIN = "xai";

const CODEX_OAUTH: OAuthClientConfig = {
  clientId: "app_EMoamEEZ73f0CkXaXp7hrann",
  authorizeUrl: "https://auth.openai.com/oauth/authorize",
  tokenUrl: "https://auth.openai.com/oauth/token",
  // The authorization server accepts exactly this redirect for this client, `localhost` included.
  redirectUri: "http://localhost:1455/auth/callback",
  scopes: [
    "openid",
    "profile",
    "email",
    "offline_access",
    "api.connectors.read",
    "api.connectors.invoke",
  ],
  // Without these the authorization server refuses the plain flow for this client.
  extraAuthorizeParams: {
    codex_cli_simplified_flow: "true",
    id_token_add_organizations: "true",
    originator: "codex_cli_rs",
  },
  tokenTimeoutMs: 15_000,
};

const XAI_OAUTH: OAuthClientConfig = {
  clientId: "b1a00492-073a-47ea-816f-4c329264a828",
  authorizeUrl: "https://auth.x.ai/oauth2/authorize",
  tokenUrl: "https://auth.x.ai/oauth2/token",
  redirectUri: "http://127.0.0.1:1456/callback",
  scopes: [
    "openid",
    "profile",
    "email",
    "offline_access",
    "grok-cli:access",
    "api:access",
  ],
  tokenTimeoutMs: 15_000,
};

const CodexClaims = type({
  "chatgpt_account_id?": "string",
  "https://api.openai.com/auth?": { "chatgpt_account_id?": "string" },
});

/** The ChatGPT account the Codex backend wants in `chatgpt-account-id`, from the id token. */
export function codexAccountId(
  idToken: string | undefined,
): string | undefined {
  const claims = CodexClaims(claimsOf(idToken));
  if (claims instanceof type.errors) return undefined;
  return (
    headerSafe(claims.chatgpt_account_id) ??
    headerSafe(claims["https://api.openai.com/auth"]?.chatgpt_account_id)
  );
}

const XaiClaims = type({ "sub?": "string" });

/** The xAI user the chat proxy wants named, from the access token's subject. */
export function xaiUserId(accessToken: string): string | undefined {
  const claims = XaiClaims(claimsOf(accessToken));
  if (claims instanceof type.errors) return undefined;
  return headerSafe(claims.sub);
}

// A refresh answer often omits the id token, so the account id the first exchange found is kept
// by the refresher from the credential's metadata.
function codexTokens(
  response: TokenResponse,
  now: number,
  previousRefresh?: string,
): BaseTokens & { accountId?: string } {
  const accountId = codexAccountId(response.id_token);
  return {
    ...baseTokensFromResponse(response, now, previousRefresh),
    ...(accountId === undefined ? {} : { accountId }),
  };
}

/** The sign-in, exchange and refresh of each subscription a model connection may run on. */
export function modelLoginProviders(
  fetchImpl: FetchLike = fetch,
): OAuthLoginProviders {
  return {
    [CODEX_PLUGIN]: {
      oauthConfig: CODEX_OAUTH,
      exchange: async (code, verifier, now) =>
        codexTokens(
          await exchangeCode(CODEX_OAUTH, code, verifier, fetchImpl),
          now,
        ),
      refresh: async (refreshSecret, now) =>
        codexTokens(
          await refreshTokenRequest(CODEX_OAUTH, refreshSecret, fetchImpl),
          now,
          refreshSecret,
        ),
      metadata: (tokens) => {
        const accountId = (tokens as { accountId?: unknown }).accountId;
        return typeof accountId === "string" ? { accountId } : {};
      },
    },
    [XAI_PLUGIN]: {
      oauthConfig: XAI_OAUTH,
      exchange: async (code, verifier, now) =>
        baseTokensFromResponse(
          await exchangeCode(XAI_OAUTH, code, verifier, fetchImpl),
          now,
          undefined,
        ),
      refresh: async (refreshSecret, now) =>
        baseTokensFromResponse(
          await refreshTokenRequest(XAI_OAUTH, refreshSecret, fetchImpl),
          now,
          refreshSecret,
        ),
      metadata: (tokens) => {
        const userId = xaiUserId(tokens.access);
        return userId === undefined ? {} : { accountId: userId };
      },
    },
  };
}

/**
 * The `/oauth-logins` routes under the tenant. Logins are tenant-owned, and starting one writes a
 * credential the tenant holds, so it takes the grant a credential create takes. The refresher
 * renews them (credentials/refresher.ts).
 */
export function createModelLoginRoutes(options: {
  db: VaultDb;
  cipher: CredentialCipher;
  providers: OAuthLoginProviders;
}) {
  const routes = new Hono<AccessEnv>();
  const logins = mountOAuthLogin(routes, {
    db: options.db,
    cipher: options.cipher,
    providers: options.providers,
    requireGrant: requireGrant("credential:*", "create"),
    caller: (c) => {
      const actor = actorOf(c);
      return { tenantId: actor.tenantId, userId: actor.id };
    },
    onError: (error, context) =>
      log.warn("Model login failed for {provider}: {failure}", {
        provider: context.provider,
        failure: error instanceof Error ? error.name : "unknown",
      }),
  });
  return { routes, close: logins.close };
}
