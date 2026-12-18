import {
  baseTokensFromResponse,
  exchangeCode,
  OAuthTokenEndpointError,
  refreshTokenRequest,
  type BaseTokens,
  type OAuthClientConfig,
  type TokenResponse,
} from "@corbits/oauth-core";
import { CHATGPT_ORIGINATOR } from "@corbits-builder/ai/catalog";
import { type } from "arktype";

export type ChatGptTokens = BaseTokens & { accountId?: string };

/** Refresh this long before a token expires, so none lapses while a request is in flight. */
export const CHATGPT_REFRESH_SKEW_MS = 60_000;

// OpenAI's public client for "Sign in with ChatGPT". It accepts only this id, loopback redirect and
// these extra parameters together.
export const CHATGPT_OAUTH: OAuthClientConfig = {
  clientId: "app_EMoamEEZ73f0CkXaXp7hrann",
  authorizeUrl: "https://auth.openai.com/oauth/authorize",
  tokenUrl: "https://auth.openai.com/oauth/token",
  redirectUri: "http://localhost:1455/auth/callback",
  scopes: [
    "openid",
    "profile",
    "email",
    "offline_access",
    "api.connectors.read",
    "api.connectors.invoke",
  ],
  extraAuthorizeParams: {
    codex_cli_simplified_flow: "true",
    id_token_add_organizations: "true",
    originator: CHATGPT_ORIGINATOR,
  },
  tokenTimeoutMs: 15_000,
};

const AUTH_CLAIM = "https://api.openai.com/auth";
const IdTokenClaims = type("string.json.parse").to({
  "chatgpt_account_id?": "string",
  [`${AUTH_CLAIM}?`]: { "chatgpt_account_id?": "string" },
});

/** The tokens as the vault seals them, which also tells a ChatGPT sign-in from any other credential. */
export const SealedChatGptTokens = type("string.json.parse").to({
  access: "string",
  "refresh?": "string",
  "expiresAt?": "number",
  "accountId?": "string",
});

// The account id becomes a request header, which these characters would split or cut short.
const headerSafe = (value: string | undefined): string | undefined =>
  value === undefined || /[\r\n\0]/u.test(value) ? undefined : value;

/** The ChatGPT account an `id_token` names. It came straight from OpenAI over TLS, so its signature is not checked. */
export function accountIdFromIdToken(
  idToken: string | undefined,
): string | undefined {
  const payload = idToken?.split(".")[1];
  if (payload === undefined) return undefined;
  const claims = IdTokenClaims(
    Buffer.from(payload, "base64url").toString("utf8"),
  );
  if (claims instanceof type.errors) return undefined;
  return (
    headerSafe(claims.chatgpt_account_id) ??
    headerSafe(claims[AUTH_CLAIM]?.chatgpt_account_id)
  );
}

// A refresh often leaves out the refresh token and the id_token, so both are carried over from `previous`.
function tokensFrom(
  response: TokenResponse,
  now: number,
  previous?: ChatGptTokens,
): ChatGptTokens {
  const accountId =
    accountIdFromIdToken(response.id_token) ?? previous?.accountId;
  return {
    ...baseTokensFromResponse(response, now, previous?.refresh),
    ...(accountId !== undefined ? { accountId } : {}),
  };
}

export async function exchangeChatGptCode(
  code: string,
  verifier: string,
  now: number,
): Promise<ChatGptTokens> {
  return tokensFrom(await exchangeCode(CHATGPT_OAUTH, code, verifier), now);
}

export async function refreshChatGptTokens(
  previous: ChatGptTokens & { refresh: string },
  now: number,
): Promise<ChatGptTokens> {
  const response = await refreshTokenRequest(CHATGPT_OAUTH, previous.refresh);
  return tokensFrom(response, now, previous);
}

/** Whether OpenAI refused the refresh token itself, so only a new sign-in helps. It answers 401 for a used one. */
export function refreshRefused(cause: unknown): boolean {
  return (
    cause instanceof OAuthTokenEndpointError &&
    (cause.status === 400 || cause.status === 401)
  );
}
