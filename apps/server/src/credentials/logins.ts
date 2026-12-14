import {
  CODEX_PROVIDER,
  CODEX_REFRESH_SKEW_MS,
  codexOAuthConfig,
  exchangeCodexCode,
  refreshCodexTokens,
  type CodexTokens,
} from "@corbits/codex-provider";
import {
  buildAuthorizeUrl,
  callbackTargetFor,
  generatePkce,
  generateState,
  isTokenExpired,
  startCallbackServer,
  type CallbackFailure,
} from "@corbits/oauth-core";
import { type } from "arktype";
import { mayChange, personOf } from "../auth/auth.ts";
import { json, readJsonBody, refuse, requireParam, type Router } from "../auth/router.ts";
import type { Store } from "../db/store.ts";
import {
  countPendingLogins,
  HUGGINGFACE_PROVIDER,
  MAX_PENDING_LOGINS_PER_TENANT,
  OPENROUTER_PROVIDER,
  pruneLogins,
  startHuggingFaceLogin,
  startOpenRouterLogin,
  type LoginEntry,
} from "./oauth-pkce.ts";
import type { Vault } from "./vault.ts";

const TENANT_BASE = "/api/tenants/:tenantId";
// How long a started sign-in holds the callback port before it gives up.
const SIGN_IN_WAIT_MS = 15 * 60_000;

const CodexTokensSchema = type("string.json.parse").to({
  access: "string",
  "refresh?": "string",
  "expiresAt?": "number",
  "accountId?": "string",
});

const OAuthLoginBody = type({
  provider: "string > 0",
  "providerId?": "string",
  "credentialName?": "string",
});

/** The current access token of each ChatGPT login, refreshed before it expires. */
export class CodexKeys {
  private readonly current = new Map<string, CodexTokens>();

  constructor(private readonly vault: Vault) {}

  /** Drops cached tokens for a credential so revoked or deleted sign-ins stop immediately. */
  evict(credentialId: string): void {
    for (const key of this.current.keys()) {
      if (key.endsWith(`:${credentialId}`)) this.current.delete(key);
    }
  }

  /** A reader of the login's access token that stays current while the server runs. */
  async keyFor(tenantId: string, credentialId: string): Promise<{ key: () => string; accountId?: string }> {
    const cacheKey = `${tenantId}:${credentialId}`;
    if (!this.vault.isActive(tenantId, credentialId)) {
      this.current.delete(cacheKey);
      throw new Error("The ChatGPT sign-in is gone; sign in again in Settings.");
    }
    if (!this.current.has(cacheKey)) {
      const sealed = await this.vault.secretOf(tenantId, credentialId);
      if (sealed === undefined) throw new Error("The ChatGPT sign-in is gone; sign in again in Settings.");
      this.current.set(cacheKey, CodexTokensSchema.assert(sealed));
      await this.renew(tenantId, credentialId);
    }
    const tokens = this.current.get(cacheKey);
    return {
      key: () => {
        if (!this.vault.isActive(tenantId, credentialId)) {
          this.current.delete(cacheKey);
          throw new Error("The ChatGPT sign-in is gone; sign in again in Settings.");
        }
        const current = this.current.get(cacheKey);
        if (!current) throw new Error("The ChatGPT sign-in is gone; sign in again in Settings.");
        return current.access;
      },
      ...(tokens?.accountId ? { accountId: tokens.accountId } : {}),
    };
  }

  private async renew(tenantId: string, credentialId: string): Promise<void> {
    const cacheKey = `${tenantId}:${credentialId}`;
    if (!this.vault.isActive(tenantId, credentialId)) {
      this.current.delete(cacheKey);
      return;
    }
    const tokens = this.current.get(cacheKey);
    if (!tokens) return;
    if (isTokenExpired(tokens, Date.now(), CODEX_REFRESH_SKEW_MS) && tokens.refresh) {
      const fresh = await refreshCodexTokens(tokens.refresh, Date.now(), tokens);
      if (!this.vault.isActive(tenantId, credentialId)) {
        this.current.delete(cacheKey);
        return;
      }
      this.current.set(cacheKey, fresh);
      await this.vault.replaceSecret(tenantId, credentialId, JSON.stringify(fresh));
    }
    const expiresAt = this.current.get(cacheKey)?.expiresAt;
    if (expiresAt === undefined) return;
    const wait = Math.max(expiresAt - CODEX_REFRESH_SKEW_MS - Date.now(), 1_000);
    setTimeout(() => {
      void (async () => {
        try {
          await this.renew(tenantId, credentialId);
        } catch (cause) {
          process.stderr.write(`ChatGPT token refresh failed: ${cause instanceof Error ? cause.name : "unknown"}\n`);
        }
      })();
    }, wait).unref();
  }
}

async function startCodexLogin(
  logins: Map<string, LoginEntry>,
  vault: Vault,
  input: { tenantId: string; providerId?: string; credentialName?: string },
): Promise<Response> {
  const pkce = generatePkce();
  const state = generateState();
  const server = await startCallbackServer(state, {
    ...callbackTargetFor(codexOAuthConfig),
    doneHtml: "<!doctype html><meta charset=utf-8><title>Signed in</title><p>Signed in to ChatGPT. You can close this tab.",
    failedHtml: (failure: CallbackFailure) => `<!doctype html><meta charset=utf-8><title>Sign-in failed</title><p>The sign-in failed (${failure.code}).`,
  });
  const loginId = crypto.randomUUID();
  const createdAt = Date.now();
  logins.set(loginId, { tenantId: input.tenantId, state: { status: "pending" }, createdAt });
  void (async () => {
    try {
      const code = await server.waitForCode(AbortSignal.timeout(SIGN_IN_WAIT_MS));
      const tokens = await exchangeCodexCode(code, pkce.verifier, Date.now());
      const credential = await vault.addCredential({
        tenantId: input.tenantId,
        providerId: input.providerId ?? CODEX_PROVIDER,
        name: input.credentialName ?? "ChatGPT",
        type: "oauth_token",
        secret: JSON.stringify(tokens),
        metadata: tokens.accountId ? { accountId: tokens.accountId } : null,
      });
      logins.set(loginId, {
        tenantId: input.tenantId,
        createdAt,
        settledAt: Date.now(),
        state: { status: "completed", credentialId: credential.id },
      });
    } catch (cause) {
      process.stderr.write(`ChatGPT sign-in failed: ${cause instanceof Error ? cause.name : "unknown"}\n`);
      logins.set(loginId, {
        tenantId: input.tenantId,
        createdAt,
        settledAt: Date.now(),
        state: { status: "failed", message: "Could not complete sign-in. Try again." },
      });
    } finally {
      server.close();
    }
  })();
  return json({ loginId, authorizeUrl: buildAuthorizeUrl(codexOAuthConfig, pkce, state) });
}

export function mountLogins(router: Router, vault: Vault, store: Store | undefined = router.store) {
  const logins = new Map<string, LoginEntry>();

  router.post(`${TENANT_BASE}/oauth-logins`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    if (!mayChange(store, request, tenantId))
      return refuse(403, "forbidden", "A member of this workspace can read its logins but not change them.");
    const body = OAuthLoginBody(await readJsonBody(request));
    if (body instanceof type.errors) return refuse(400, "invalid_request", body.summary);
    pruneLogins(logins);
    if (countPendingLogins(logins, tenantId) >= MAX_PENDING_LOGINS_PER_TENANT) {
      return refuse(429, "too_many_logins", "Too many pending sign-ins. Finish or wait for an existing sign-in first.");
    }
    const userId = store ? personOf(store, request)?.id : undefined;
    const baseInput = {
      tenantId,
      ...(userId !== undefined ? { userId } : {}),
      ...(body.providerId !== undefined ? { providerId: body.providerId } : {}),
      ...(body.credentialName !== undefined ? { credentialName: body.credentialName } : {}),
    };
    if (body.provider === CODEX_PROVIDER) return startCodexLogin(logins, vault, baseInput);
    if (body.provider === OPENROUTER_PROVIDER) return startOpenRouterLogin(logins, vault, store, baseInput);
    if (body.provider === HUGGINGFACE_PROVIDER) return startHuggingFaceLogin(logins, vault, store, baseInput);
    return refuse(400, "unsupported_login", "Supported sign-ins are ChatGPT, OpenRouter, and Hugging Face.");
  });

  router.get(`${TENANT_BASE}/oauth-logins/:loginId`, (_request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const loginId = requireParam(params, "loginId");
    pruneLogins(logins);
    const entry = logins.get(loginId);
    return entry && entry.tenantId === tenantId ? json(entry.state) : refuse(404, "not_found", "No such sign-in.");
  });
}
