import { CHATGPT_ORIGINATOR } from "@corbits-builder/ai/catalog";
import { type } from "arktype";
import {
  exchangeCode,
  refreshTokens,
  TokenEndpointError,
  type GrantedTokens,
  type OAuthClient,
} from "./oauth-client.ts";

export type ChatGptTokens = Omit<GrantedTokens, "answer"> & {
  accountId?: string;
};

/** Refresh this long before a token expires, so none lapses while a request is in flight. */
export const CHATGPT_REFRESH_SKEW_MS = 60_000;

// OpenAI's public client for "Sign in with ChatGPT". It accepts only this id, loopback redirect and
// these extra parameters together.
export const CHATGPT_OAUTH: OAuthClient = {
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

// The vault stores the result, so the raw answer with its id_token is left out. A refresh often has
// no id_token, so the account is carried over.
function tokensFrom(
  { answer, ...tokens }: GrantedTokens,
  previousAccountId?: string,
): ChatGptTokens {
  const accountId = accountIdFromIdToken(answer.id_token) ?? previousAccountId;
  return { ...tokens, ...(accountId !== undefined ? { accountId } : {}) };
}

export async function exchangeChatGptCode(
  code: string,
  verifier: string,
  now: number,
): Promise<ChatGptTokens> {
  return tokensFrom(await exchangeCode(CHATGPT_OAUTH, code, verifier, now));
}

export async function refreshChatGptTokens(
  previous: ChatGptTokens & { refresh: string },
  now: number,
): Promise<ChatGptTokens> {
  const tokens = await refreshTokens(CHATGPT_OAUTH, previous.refresh, now);
  return tokensFrom(tokens, previous.accountId);
}

/** Whether OpenAI refused the refresh token itself, so only a new sign-in helps. It answers 401 for a used one. */
export function refreshRefused(cause: unknown): boolean {
  return (
    cause instanceof TokenEndpointError &&
    (cause.status === 400 || cause.status === 401)
  );
}
