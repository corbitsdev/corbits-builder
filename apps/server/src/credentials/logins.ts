import {
  buildAuthorizeUrl,
  callbackTargetFor,
  generatePkce,
  generateState,
  isTokenExpired,
  startCallbackServer,
  type CallbackFailure,
} from "@corbits/oauth-core";
import { CHATGPT_PROVIDER } from "@corbits-builder/ai/catalog";
import { type } from "arktype";
import { personOf, requireWorkspaceChange } from "../auth/auth.ts";
import {
  json,
  readJsonBody,
  refuse,
  requireParam,
  type Router,
} from "../auth/router.ts";
import type { Store } from "../db/store.ts";
import {
  CHATGPT_OAUTH,
  CHATGPT_REFRESH_SKEW_MS,
  exchangeChatGptCode,
  refreshChatGptTokens,
  refreshRefused,
  SealedChatGptTokens,
  type ChatGptTokens,
} from "./chatgpt-oauth.ts";
import {
  countPendingLogins,
  HUGGINGFACE_PROVIDER,
  MAX_PENDING_LOGINS_PER_TENANT,
  OPENROUTER_PROVIDER,
  pruneLogins,
  runLoginAttempt,
  startHuggingFaceLogin,
  startOpenRouterLogin,
  type LoginEntry,
} from "./oauth-pkce.ts";
import type { Vault } from "./vault.ts";

const TENANT_BASE = "/api/tenants/:tenantId";

const REFRESH_RETRY_MS = 60_000;

const OAuthLoginBody = type({
  provider: "string > 0",
  "providerId?": "string",
  "credentialName?": "string",
});

/** The current access token of each ChatGPT login, refreshed before it expires. */
export class ChatGptKeys {
  private readonly current = new Map<string, ChatGptTokens>();
  // A refresh token may work only once, so callers that arrive during a load or a refresh wait for it.
  private readonly loading = new Map<string, Promise<void>>();

  constructor(private readonly vault: Vault) {}

  /** A reader of the login's access token that stays current while the server runs. */
  async keyFor(
    tenantId: string,
    credentialId: string,
  ): Promise<{ key: () => string; accountId?: string }> {
    const cacheKey = `${tenantId}:${credentialId}`;
    if (!this.vault.isActive(tenantId, credentialId)) {
      this.current.delete(cacheKey);
      throw new Error(
        "The ChatGPT sign-in is gone; sign in again in Settings.",
      );
    }
    if (!this.current.has(cacheKey))
      await (this.loading.get(cacheKey) ??
        this.exclusively(cacheKey, () => this.load(tenantId, credentialId)));
    const tokens = this.current.get(cacheKey);
    return {
      key: () => {
        if (!this.vault.isActive(tenantId, credentialId)) {
          this.current.delete(cacheKey);
          throw new Error(
            "The ChatGPT sign-in is gone; sign in again in Settings.",
          );
        }
        const current = this.current.get(cacheKey);
        if (!current)
          throw new Error(
            "The ChatGPT sign-in is gone; sign in again in Settings.",
          );
        return current.access;
      },
      ...(tokens?.accountId ? { accountId: tokens.accountId } : {}),
    };
  }

  private async exclusively(
    cacheKey: string,
    work: () => Promise<void>,
  ): Promise<void> {
    const running = work();
    this.loading.set(cacheKey, running);
    try {
      await running;
    } finally {
      this.loading.delete(cacheKey);
    }
  }

  private async load(tenantId: string, credentialId: string): Promise<void> {
    const sealed = await this.vault.secretOf(tenantId, credentialId);
    if (sealed === undefined)
      throw new Error(
        "The ChatGPT sign-in is gone; sign in again in Settings.",
      );
    await this.renew(
      tenantId,
      credentialId,
      SealedChatGptTokens.assert(sealed),
    );
  }

  /** Caches the login's tokens, refreshed first when they are about to expire, so a failed refresh caches nothing. */
  private async renew(
    tenantId: string,
    credentialId: string,
    tokens: ChatGptTokens,
  ): Promise<void> {
    const cacheKey = `${tenantId}:${credentialId}`;
    const { refresh } = tokens;
    const due = isTokenExpired(tokens, Date.now(), CHATGPT_REFRESH_SKEW_MS);
    const fresh =
      due && refresh
        ? await refreshChatGptTokens({ ...tokens, refresh }, Date.now())
        : tokens;
    if (!this.vault.isActive(tenantId, credentialId)) {
      this.current.delete(cacheKey);
      return;
    }
    this.current.set(cacheKey, fresh);
    if (fresh.expiresAt !== undefined)
      this.renewIn(
        Math.max(fresh.expiresAt - CHATGPT_REFRESH_SKEW_MS - Date.now(), 1_000),
        tenantId,
        credentialId,
        fresh,
      );
    if (fresh !== tokens)
      await this.vault.replaceSecret(
        tenantId,
        credentialId,
        JSON.stringify(fresh),
      );
  }

  /** Renews `tokens` after `wait`, unless others were loaded by then, which have a timer of their own. */
  private renewIn(
    wait: number,
    tenantId: string,
    credentialId: string,
    tokens: ChatGptTokens,
  ): void {
    const cacheKey = `${tenantId}:${credentialId}`;
    setTimeout(() => {
      void (async () => {
        if (this.current.get(cacheKey) !== tokens) return;
        if (!this.vault.isActive(tenantId, credentialId)) {
          this.current.delete(cacheKey);
          return;
        }
        try {
          await this.exclusively(cacheKey, () =>
            this.renew(tenantId, credentialId, tokens),
          );
        } catch (cause) {
          process.stderr.write(
            `ChatGPT token refresh failed: ${cause instanceof Error ? cause.name : "unknown"}\n`,
          );
          // Fresh tokens that could not be saved have their own timer already.
          if (this.current.get(cacheKey) === tokens && !refreshRefused(cause))
            this.renewIn(REFRESH_RETRY_MS, tenantId, credentialId, tokens);
        }
      })();
    }, wait).unref();
  }
}

async function startChatGptLogin(
  logins: Map<string, LoginEntry>,
  vault: Vault,
  input: { tenantId: string; providerId?: string; credentialName?: string },
): Promise<Response> {
  const pkce = generatePkce();
  const state = generateState();
  const server = await startCallbackServer(state, {
    ...callbackTargetFor(CHATGPT_OAUTH),
    doneHtml:
      "<!doctype html><meta charset=utf-8><title>Signed in</title><p>Signed in to ChatGPT. You can close this tab.",
    failedHtml: (failure: CallbackFailure) =>
      `<!doctype html><meta charset=utf-8><title>Sign-in failed</title><p>The sign-in failed (${failure.code}).`,
  });
  return runLoginAttempt({
    logins,
    tenantId: input.tenantId,
    server,
    authorizeUrl: buildAuthorizeUrl(CHATGPT_OAUTH, pkce, state),
    providerLabel: "ChatGPT",
    failureMessage: "Could not complete sign-in. Try again.",
    complete: async (code) => {
      const tokens = await exchangeChatGptCode(code, pkce.verifier, Date.now());
      const credential = await vault.addCredential({
        tenantId: input.tenantId,
        providerId: input.providerId ?? CHATGPT_PROVIDER,
        name: input.credentialName ?? "ChatGPT",
        type: "oauth_token",
        secret: JSON.stringify(tokens),
        metadata: tokens.accountId ? { accountId: tokens.accountId } : null,
      });
      return { credentialId: credential.id };
    },
  });
}

export function mountLogins(
  router: Router,
  vault: Vault,
  store: Store | undefined = router.store,
) {
  const logins = new Map<string, LoginEntry>();

  router.post(`${TENANT_BASE}/oauth-logins`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    requireWorkspaceChange(
      store,
      request,
      tenantId,
      "A member of this workspace can read its logins but not change them.",
    );
    const body = OAuthLoginBody(await readJsonBody(request));
    if (body instanceof type.errors)
      return refuse(400, "invalid_request", body.summary);
    pruneLogins(logins);
    if (countPendingLogins(logins, tenantId) >= MAX_PENDING_LOGINS_PER_TENANT) {
      return refuse(
        429,
        "too_many_logins",
        "Too many pending sign-ins. Finish or wait for an existing sign-in first.",
      );
    }
    const userId = store ? personOf(store, request)?.id : undefined;
    const baseInput = {
      tenantId,
      ...(userId !== undefined ? { userId } : {}),
      ...(body.providerId !== undefined ? { providerId: body.providerId } : {}),
      ...(body.credentialName !== undefined
        ? { credentialName: body.credentialName }
        : {}),
    };
    if (body.provider === CHATGPT_PROVIDER)
      return startChatGptLogin(logins, vault, baseInput);
    if (body.provider === OPENROUTER_PROVIDER)
      return startOpenRouterLogin(logins, vault, store, baseInput);
    if (body.provider === HUGGINGFACE_PROVIDER)
      return startHuggingFaceLogin(logins, vault, store, baseInput);
    return refuse(
      400,
      "unsupported_login",
      "Supported sign-ins are ChatGPT, OpenRouter, and Hugging Face.",
    );
  });

  router.get(`${TENANT_BASE}/oauth-logins/:loginId`, (_request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const loginId = requireParam(params, "loginId");
    pruneLogins(logins);
    const entry = logins.get(loginId);
    return entry && entry.tenantId === tenantId
      ? json(entry.state)
      : refuse(404, "not_found", "No such sign-in.");
  });
}
