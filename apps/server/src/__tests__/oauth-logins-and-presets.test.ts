import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { MODEL_PRESETS, PROVIDER_PRESETS } from "@corbits-builder/ai/catalog";
import type { ServerAuth } from "../auth/better-auth.ts";
import { Router } from "../auth/router.ts";
import type { PluginCredentials } from "../credentials/plugin-credentials.ts";
import { Vault } from "../credentials/vault.ts";
import { env } from "../db/environment.ts";
import { Store, type State } from "../db/store.ts";

env.BUILDER_SINGLE_USER = true;

const { createLocalSessionCookie, SINGLE_USER } = await import("../auth/better-auth.ts");
const { mountAuth } = await import("../auth/auth.ts");
const { CodexKeys, mountLogins } = await import("../credentials/logins.ts");
const { Settings } = await import("../settings/settings.ts");

const TENANT_ID = "ws-oauth-test";
const originalFetch = globalThis.fetch;
const originalHfClientId = env.HF_OAUTH_CLIENT_ID;

function sha256Base64Url(input: string): string {
  return createHash("sha256")
    .update(input)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function makeMemoryStore(): Store {
  const state: State = {
    workspaces: [{ id: TENANT_ID, name: "OAuth Test", ownerId: SINGLE_USER.id, createdAt: new Date().toISOString() }],
    members: [],
    invitations: [],
    projects: [],
    settings: {},
  };
  const instance = Object.create(Store.prototype) as {
    state: State;
    save: () => Promise<void>;
    saveState: (mutate: (draft: State) => void) => Promise<void>;
  };
  instance.state = state;
  instance.save = async () => {};
  instance.saveState = async (mutate) => {
    mutate(state);
  };
  return instance as unknown as Store;
}

async function makeMemoryVault(): Promise<Vault> {
  const key = await crypto.subtle.importKey(
    "raw",
    crypto.getRandomValues(new Uint8Array(32)),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
  const instance = Object.create(Vault.prototype) as {
    key: CryptoKey;
    data: Vault["data"];
    save: () => Promise<void>;
  };
  instance.key = key;
  instance.data = { providers: [], credentials: [], catalog: [], userSecrets: [] };
  instance.save = async () => {};
  return instance as unknown as Vault;
}

function fakePluginCredentials(): PluginCredentials {
  return {
    has: async () => false,
    resolve: async () => undefined,
  } as unknown as PluginCredentials;
}

const fakeServerAuth = (): ServerAuth => ({ api: {} }) as unknown as ServerAuth;

function localCookieHeader(): string {
  const setCookie = createLocalSessionCookie(new Request("http://127.0.0.1/"));
  return setCookie.split(";")[0] ?? "";
}

async function pollLogin(
  router: Router,
  cookie: string,
  loginId: string,
): Promise<{ status: string; credentialId?: string; providerId?: string; profileId?: string; message?: string }> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const res = await router.handle(
      new Request(`http://127.0.0.1/api/tenants/${TENANT_ID}/oauth-logins/${loginId}`, {
        headers: { cookie },
      }),
    );
    expect(res?.status).toBe(200);
    const body = (await res?.json()) as {
      status: string;
      credentialId?: string;
      providerId?: string;
      profileId?: string;
      message?: string;
    };
    if (body.status !== "pending") return body;
    await Bun.sleep(25);
  }
  throw new Error("Timed out waiting for OAuth login completion.");
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalHfClientId === undefined) delete env.HF_OAUTH_CLIENT_ID;
  else env.HF_OAUTH_CLIENT_ID = originalHfClientId;
});

describe("OpenRouter OAuth PKCE login", () => {
  test("exchanges code with S256 verifier, seals key in Vault, and auto-creates default profile", async () => {
    const store = makeMemoryStore();
    const vault = await makeMemoryVault();
    const router = new Router(store);
    mountAuth(router, store, fakeServerAuth());
    const settings = new Settings(store, vault, new CodexKeys(vault), fakePluginCredentials());
    mountLogins(router, vault, store);
    const cookie = localCookieHeader();

    let capturedExchange: { code?: string; code_verifier?: string; code_challenge_method?: string } | undefined;
    globalThis.fetch = (async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://openrouter.ai/api/v1/auth/keys") {
        const rawBody = typeof init?.body === "string" ? init.body : "{}";
        capturedExchange = JSON.parse(rawBody) as {
          code?: string;
          code_verifier?: string;
          code_challenge_method?: string;
        };
        return new Response(JSON.stringify({ key: "sk-or-test-key-12345" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const startRes = await router.handle(
      new Request(`http://127.0.0.1/api/tenants/${TENANT_ID}/oauth-logins`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ provider: "openrouter" }),
      }),
    );
    expect(startRes?.status).toBe(200);
    const started = (await startRes?.json()) as { loginId: string; authorizeUrl: string };
    const authUrl = new URL(started.authorizeUrl);
    expect(authUrl.origin + authUrl.pathname).toBe("https://openrouter.ai/auth");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    const challenge = authUrl.searchParams.get("code_challenge");
    const callbackUrl = authUrl.searchParams.get("callback_url");
    expect(challenge).toBeTruthy();
    expect(callbackUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);

    const cbRes = await originalFetch(`${callbackUrl}?code=or-auth-code-xyz`);
    expect(cbRes.status).toBe(200);

    const done = await pollLogin(router, cookie, started.loginId);
    expect(done.status).toBe("completed");
    expect(done.credentialId).toBeTruthy();
    expect(done.providerId).toBe("openrouter");
    expect(done.profileId).toBe("openrouter_default");

    expect(capturedExchange?.code).toBe("or-auth-code-xyz");
    expect(capturedExchange?.code_challenge_method).toBe("S256");
    expect(capturedExchange?.code_verifier).toBeTruthy();
    expect(sha256Base64Url(capturedExchange?.code_verifier ?? "")).toBe(challenge ?? "");

    const catalog = settings.catalog(TENANT_ID);
    expect(catalog.automaticProfile).toBe("openrouter_default");
    const model = await settings.modelFor(TENANT_ID, "openrouter_default");
    expect(model?.provider).toBe("openai-compatible");
    expect(model?.baseURL).toBe("https://openrouter.ai/api/v1");
    expect(model?.key).toBe("sk-or-test-key-12345");
    expect(model?.model).toBe("anthropic/claude-sonnet-4");
  });
});

describe("Hugging Face OAuth PKCE login", () => {
  test("returns a clear error when HF_OAUTH_CLIENT_ID is unset", async () => {
    delete env.HF_OAUTH_CLIENT_ID;
    const store = makeMemoryStore();
    const vault = await makeMemoryVault();
    const router = new Router(store);
    mountAuth(router, store, fakeServerAuth());
    mountLogins(router, vault, store);
    const cookie = localCookieHeader();

    const res = await router.handle(
      new Request(`http://127.0.0.1/api/tenants/${TENANT_ID}/oauth-logins`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ provider: "huggingface" }),
      }),
    );
    expect(res?.status).toBe(400);
    const payload = (await res?.json()) as { code: string; message: string };
    expect(payload.code).toBe("hf_oauth_not_configured");
    expect(payload.message).toContain("HF_OAUTH_CLIENT_ID");
  });

  test("Hugging Face OAuth PKCE succeeds when HF_OAUTH_CLIENT_ID is set and creates huggingface_default profile", async () => {
    env.HF_OAUTH_CLIENT_ID = "hf-client-test-id";
    const store = makeMemoryStore();
    const vault = await makeMemoryVault();
    const router = new Router(store);
    mountAuth(router, store, fakeServerAuth());
    const settings = new Settings(store, vault, new CodexKeys(vault), fakePluginCredentials());
    mountLogins(router, vault, store);
    const cookie = localCookieHeader();

    let tokenForm: URLSearchParams | undefined;
    globalThis.fetch = (async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://huggingface.co/oauth/token") {
        tokenForm = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
        return new Response(
          JSON.stringify({ access_token: "hf_oauth_access_token_999", expires_in: 3600 }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const startRes = await router.handle(
      new Request(`http://127.0.0.1/api/tenants/${TENANT_ID}/oauth-logins`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ provider: "huggingface" }),
      }),
    );
    expect(startRes?.status).toBe(200);
    const started = (await startRes?.json()) as { loginId: string; authorizeUrl: string };
    const authUrl = new URL(started.authorizeUrl);
    expect(authUrl.origin + authUrl.pathname).toBe("https://huggingface.co/oauth/authorize");
    expect(authUrl.searchParams.get("client_id")).toBe("hf-client-test-id");
    expect(authUrl.searchParams.get("scope")).toBe("openid inference-api");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    const challenge = authUrl.searchParams.get("code_challenge");
    const state = authUrl.searchParams.get("state");
    const redirectUri = authUrl.searchParams.get("redirect_uri");
    expect(redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);

    const cbRes = await originalFetch(
      `${redirectUri}?code=hf-auth-code-abc&state=${encodeURIComponent(state ?? "")}`,
    );
    expect(cbRes.status).toBe(200);

    const done = await pollLogin(router, cookie, started.loginId);
    expect(done.status).toBe("completed");
    expect(done.providerId).toBe("huggingface");
    expect(done.profileId).toBe("huggingface_default");

    expect(tokenForm?.get("grant_type")).toBe("authorization_code");
    expect(tokenForm?.get("client_id")).toBe("hf-client-test-id");
    expect(tokenForm?.get("code")).toBe("hf-auth-code-abc");
    expect(sha256Base64Url(tokenForm?.get("code_verifier") ?? "")).toBe(challenge ?? "");

    const model = await settings.modelFor(TENANT_ID, "huggingface_default");
    expect(model?.provider).toBe("openai-compatible");
    expect(model?.baseURL).toBe("https://router.huggingface.co/v1");
    expect(model?.key).toBe("hf_oauth_access_token_999");
    expect(model?.model).toBe("deepseek-ai/DeepSeek-V3-0324");
  });
});

describe("Curated catalog presets", () => {
  test("exports curated provider presets and model presets", () => {
    const byId = new Map(PROVIDER_PRESETS.map((preset) => [preset.id, preset]));
    expect(byId.get("openrouter")?.baseURL).toBe("https://openrouter.ai/api/v1");
    expect(byId.get("openrouter")?.models.map((m) => m.id)).toEqual([
      "anthropic/claude-sonnet-4",
      "openai/gpt-4.1",
      "qwen/qwen3-coder",
    ]);
    expect(byId.get("huggingface")?.baseURL).toBe("https://router.huggingface.co/v1");
    expect(byId.get("huggingface")?.models.map((m) => m.id)).toEqual([
      "deepseek-ai/DeepSeek-V3-0324",
      "Qwen/Qwen2.5-Coder-32B-Instruct",
    ]);
    expect(byId.get("fireworks")?.baseURL).toBe("https://api.fireworks.ai/inference/v1");
    expect(byId.get("fireworks")?.models.map((m) => m.id)).toEqual([
      "accounts/fireworks/models/deepseek-v3",
      "accounts/fireworks/models/qwen3-235b-a22b",
    ]);
    expect(byId.get("opencode-go")?.baseURL).toBe("https://opencode.ai/zen/go/v1");
    expect(byId.get("opencode-zen")?.baseURL).toBe("https://opencode.ai/zen/v1");

    const modelPresetIds = new Set(MODEL_PRESETS.map((preset) => preset.id));
    expect(modelPresetIds.has("anthropic/claude-sonnet-4")).toBe(true);
    expect(modelPresetIds.has("deepseek-ai/DeepSeek-V3-0324")).toBe(true);
    expect(modelPresetIds.has("accounts/fireworks/models/deepseek-v3")).toBe(true);
  });
});
