import { createServer } from "node:http";
import {
  buildAuthorizeUrl,
  exchangeCode,
  generatePkce,
  generateState,
  startCallbackServer,
  type CallbackFailure,
  type OAuthClientConfig,
} from "@corbits/oauth-core";
import { PROVIDER_PRESETS, type ProviderPreset } from "@corbits-builder/ai/catalog";
import { type } from "arktype";
import { json, refuse } from "../auth/router.ts";
import { env } from "../db/environment.ts";
import type { Store } from "../db/store.ts";
import { registerOAuthProvider } from "../settings/settings-records.ts";
import type { Vault } from "./vault.ts";

export type LoginState =
  | { status: "pending" }
  | { status: "completed"; credentialId: string; providerId?: string; profileId?: string }
  | { status: "failed"; message: string };

export type LoginEntry = {
  tenantId: string;
  state: LoginState;
  createdAt: number;
  settledAt?: number;
};

export const MAX_PENDING_LOGINS_PER_TENANT = 5;
const SETTLED_LOGIN_TTL_MS = 10 * 60_000;
const EXPIRED_PENDING_LOGIN_MS = 16 * 60_000;

export function pruneLogins(logins: Map<string, LoginEntry>, now = Date.now()): void {
  for (const [id, entry] of logins) {
    if (entry.state.status === "pending") {
      if (now - entry.createdAt > EXPIRED_PENDING_LOGIN_MS) logins.delete(id);
    } else if (now - (entry.settledAt ?? entry.createdAt) > SETTLED_LOGIN_TTL_MS) {
      logins.delete(id);
    }
  }
}

export function countPendingLogins(logins: Map<string, LoginEntry>, tenantId: string): number {
  let count = 0;
  for (const entry of logins.values()) {
    if (entry.tenantId === tenantId && entry.state.status === "pending") count++;
  }
  return count;
}

export type LoginStartInput = {
  tenantId: string;
  userId?: string;
  providerId?: string;
  credentialName?: string;
};

type LoopbackCodeServer = {
  port: number;
  waitForCode: (signal: AbortSignal) => Promise<string>;
  close: () => void;
};

export const OPENROUTER_PROVIDER = "openrouter";
export const HUGGINGFACE_PROVIDER = "huggingface";

const SIGN_IN_WAIT_MS = 15 * 60_000;
const TOKEN_TIMEOUT_MS = 30_000;
const OPENROUTER_AUTH_URL = "https://openrouter.ai/auth";
const OPENROUTER_KEYS_URL = "https://openrouter.ai/api/v1/auth/keys";
const HF_AUTHORIZE_URL = "https://huggingface.co/oauth/authorize";
const HF_TOKEN_URL = "https://huggingface.co/oauth/token";
const HF_SCOPES = ["openid", "inference-api"] as const;

const OpenRouterKeyResponse = type({
  key: "string > 0",
});

const NonEmptyToken = type("string > 0");

function presetFor(id: string): ProviderPreset {
  const found = PROVIDER_PRESETS.find((preset) => preset.id === id);
  if (!found) throw new Error(`Missing provider preset: ${id}`);
  return found;
}

function presetModels(preset: ProviderPreset) {
  return preset.models.map((model) => ({
    id: model.id,
    label: model.label,
    contextWindow: model.contextWindow,
    ...(model.maxOutputTokens !== undefined ? { maxOutputTokens: model.maxOutputTokens } : {}),
    ...(model.efforts !== undefined ? { efforts: [...model.efforts] } : {}),
  }));
}

async function startOpenRouterCallbackServer(): Promise<LoopbackCodeServer> {
  let outcome: { code: string } | { error: Error } | undefined;
  let waiter: { resolve: (code: string) => void; reject: (error: Error) => void } | undefined;
  let wait: Promise<string> | undefined;
  let settled = false;

  const finish = (next: { code: string } | { error: Error }) => {
    if (settled) return;
    settled = true;
    outcome = next;
    if (!waiter) return;
    if ("error" in next) waiter.reject(next.error);
    else waiter.resolve(next.code);
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/callback") {
      res.statusCode = 404;
      res.end("Not found");
      return;
    }
    const error = url.searchParams.get("error");
    const code = url.searchParams.get("code");
    if (error !== null || code === null || code.length === 0) {
      res.statusCode = 400;
      res.setHeader("content-type", "text/html; charset=utf-8");
      res.end("<!doctype html><meta charset=utf-8><title>Sign-in failed</title><p>The OpenRouter sign-in failed.");
      finish({ error: new Error(error !== null ? `OpenRouter error: ${error}` : "OpenRouter returned no code.") });
      return;
    }
    res.statusCode = 200;
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end("<!doctype html><meta charset=utf-8><title>Signed in</title><p>Signed in to OpenRouter. You can close this tab.");
    finish({ code });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    server.close();
    throw new Error("OpenRouter callback server did not expose a bound port.");
  }

  return {
    port: address.port,
    waitForCode: (signal) => {
      if (signal.aborted) finish({ error: new Error("OpenRouter sign-in timed out.") });
      else signal.addEventListener("abort", () => finish({ error: new Error("OpenRouter sign-in timed out.") }), { once: true });
      if (wait !== undefined) return wait;
      wait = new Promise<string>((resolve, reject) => {
        if (outcome !== undefined) {
          if ("error" in outcome) reject(outcome.error);
          else resolve(outcome.code);
          return;
        }
        waiter = { resolve, reject };
      });
      return wait;
    },
    close: () => {
      server.close();
      finish({ error: new Error("OpenRouter callback server closed.") });
    },
  };
}

async function exchangeOpenRouterCode(code: string, verifier: string): Promise<string> {
  const response = await fetch(OPENROUTER_KEYS_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      code,
      code_verifier: verifier,
      code_challenge_method: "S256",
    }),
    redirect: "manual",
    signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
  });
  if (response.type === "opaqueredirect" || response.redirected || (response.status >= 300 && response.status < 400)) {
    throw new Error(`OpenRouter key exchange refused redirect (${String(response.status)}).`);
  }
  if (!response.ok) {
    throw new Error(`OpenRouter key exchange failed (${String(response.status)}).`);
  }
  const payload = OpenRouterKeyResponse(await response.json());
  if (payload instanceof type.errors) {
    throw new Error(`OpenRouter key exchange returned an invalid payload: ${payload.summary}`);
  }
  return payload.key;
}

async function registerPresetProvider(
  vault: Vault,
  store: Store | undefined,
  preset: ProviderPreset,
  input: { tenantId: string; userId?: string; credentialId: string; name?: string },
): Promise<{ providerId: string; profileId: string } | undefined> {
  if (store) {
    return registerOAuthProvider(store, vault, {
      tenantId: input.tenantId,
      ...(input.userId !== undefined ? { userId: input.userId } : {}),
      id: preset.id,
      name: input.name ?? preset.label,
      api: preset.api,
      baseURL: preset.baseURL,
      credentialId: input.credentialId,
      models: presetModels(preset),
    });
  }
  vault.data.catalog.push({
    id: crypto.randomUUID(),
    tenantId: input.tenantId,
    name: input.name ?? preset.label,
    plugin: preset.api,
    baseURL: preset.baseURL,
    credentialId: input.credentialId,
    disabled: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  await vault.save();
  return undefined;
}

export async function startOpenRouterLogin(
  logins: Map<string, LoginEntry>,
  vault: Vault,
  store: Store | undefined,
  input: LoginStartInput,
): Promise<Response> {
  const preset = presetFor(OPENROUTER_PROVIDER);
  const pkce = generatePkce();
  const server = await startOpenRouterCallbackServer();
  const callbackUrl = `http://127.0.0.1:${String(server.port)}/callback`;
  const authorizeUrl = `${OPENROUTER_AUTH_URL}?callback_url=${encodeURIComponent(callbackUrl)}&code_challenge=${pkce.challenge}&code_challenge_method=S256`;
  const loginId = crypto.randomUUID();
  const createdAt = Date.now();
  logins.set(loginId, { tenantId: input.tenantId, state: { status: "pending" }, createdAt });
  void (async () => {
    try {
      const code = await server.waitForCode(AbortSignal.timeout(SIGN_IN_WAIT_MS));
      const apiKey = await exchangeOpenRouterCode(code, pkce.verifier);
      const credential = await vault.addCredential({
        tenantId: input.tenantId,
        providerId: input.providerId ?? OPENROUTER_PROVIDER,
        name: input.credentialName ?? preset.label,
        type: "oauth_token",
        secret: apiKey,
      });
      const registered = await registerPresetProvider(vault, store, preset, {
        tenantId: input.tenantId,
        ...(input.userId !== undefined ? { userId: input.userId } : {}),
        credentialId: credential.id,
        name: input.credentialName ?? preset.label,
      });
      logins.set(loginId, {
        tenantId: input.tenantId,
        createdAt,
        settledAt: Date.now(),
        state: {
          status: "completed",
          credentialId: credential.id,
          ...(registered ? { providerId: registered.providerId, profileId: registered.profileId } : {}),
        },
      });
    } catch (cause) {
      process.stderr.write(`OpenRouter sign-in failed: ${cause instanceof Error ? cause.name : "unknown"}\n`);
      logins.set(loginId, {
        tenantId: input.tenantId,
        createdAt,
        settledAt: Date.now(),
        state: { status: "failed", message: "Could not complete OpenRouter sign-in. Try again." },
      });
    } finally {
      server.close();
    }
  })();
  return json({ loginId, authorizeUrl });
}

async function finishHuggingFaceLogin(params: {
  logins: Map<string, LoginEntry>;
  vault: Vault;
  store: Store | undefined;
  preset: ProviderPreset;
  input: LoginStartInput;
  hfConfig: OAuthClientConfig;
  verifier: string;
  server: { waitForCode: (signal: AbortSignal) => Promise<string>; close: () => void };
  loginId: string;
  createdAt: number;
}): Promise<void> {
  const { logins, vault, store, preset, input, hfConfig, verifier, server, loginId, createdAt } = params;
  try {
    const code = await server.waitForCode(AbortSignal.timeout(SIGN_IN_WAIT_MS));
    const tokens = await exchangeCode(hfConfig, code, verifier);
    const accessToken = NonEmptyToken(tokens.access_token);
    if (accessToken instanceof type.errors) throw new Error("Hugging Face returned an empty access token.");
    const expiresAt =
      tokens.expires_in !== undefined ? new Date(Date.now() + tokens.expires_in * 1000).toISOString() : null;
    const credential = await vault.addCredential({
      tenantId: input.tenantId,
      providerId: input.providerId ?? HUGGINGFACE_PROVIDER,
      name: input.credentialName ?? preset.label,
      type: "oauth_token",
      secret: accessToken,
      ...(tokens.refresh_token !== undefined ? { refresh: tokens.refresh_token } : {}),
      expiresAt,
    });
    const registered = await registerPresetProvider(vault, store, preset, {
      tenantId: input.tenantId,
      ...(input.userId !== undefined ? { userId: input.userId } : {}),
      credentialId: credential.id,
      name: input.credentialName ?? preset.label,
    });
    logins.set(loginId, {
      tenantId: input.tenantId,
      createdAt,
      settledAt: Date.now(),
      state: {
        status: "completed",
        credentialId: credential.id,
        ...(registered ? { providerId: registered.providerId, profileId: registered.profileId } : {}),
      },
    });
  } catch (cause) {
    process.stderr.write(`Hugging Face sign-in failed: ${cause instanceof Error ? cause.name : "unknown"}\n`);
    logins.set(loginId, {
      tenantId: input.tenantId,
      createdAt,
      settledAt: Date.now(),
      state: { status: "failed", message: "Could not complete Hugging Face sign-in. Try again." },
    });
  } finally {
    server.close();
  }
}

export async function startHuggingFaceLogin(
  logins: Map<string, LoginEntry>,
  vault: Vault,
  store: Store | undefined,
  input: LoginStartInput,
): Promise<Response> {
  const clientId = env.HF_OAUTH_CLIENT_ID;
  if (clientId === undefined || clientId.length === 0) {
    return refuse(
      400,
      "hf_oauth_not_configured",
      "Hugging Face OAuth PKCE requires HF_OAUTH_CLIENT_ID to be set on the server, or use a Hugging Face API token directly.",
    );
  }
  const preset = presetFor(HUGGINGFACE_PROVIDER);
  const pkce = generatePkce();
  const state = generateState();
  const server = await startCallbackServer(state, {
    port: 0,
    host: "127.0.0.1",
    path: "/callback",
    doneHtml: "<!doctype html><meta charset=utf-8><title>Signed in</title><p>Signed in to Hugging Face. You can close this tab.",
    failedHtml: (failure: CallbackFailure) => `<!doctype html><meta charset=utf-8><title>Sign-in failed</title><p>The sign-in failed (${failure.code}).`,
  });
  const redirectUri = `http://127.0.0.1:${String(server.port)}/callback`;
  const hfConfig: OAuthClientConfig = {
    clientId,
    authorizeUrl: HF_AUTHORIZE_URL,
    tokenUrl: HF_TOKEN_URL,
    redirectUri,
    scopes: HF_SCOPES,
    tokenTimeoutMs: TOKEN_TIMEOUT_MS,
  };
  const loginId = crypto.randomUUID();
  const createdAt = Date.now();
  logins.set(loginId, { tenantId: input.tenantId, state: { status: "pending" }, createdAt });
  void finishHuggingFaceLogin({ logins, vault, store, preset, input, hfConfig, verifier: pkce.verifier, server, loginId, createdAt });
  return json({ loginId, authorizeUrl: buildAuthorizeUrl(hfConfig, pkce, state) });
}
