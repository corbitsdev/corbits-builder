import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mountAuth } from "../auth/auth.ts";
import {
  createLocalSessionCookie,
  SINGLE_USER,
} from "../auth/local-session.ts";
import { Router } from "../auth/router.ts";
import * as dbModule from "../db/db.ts";
import { env } from "../db/environment.ts";
import { Store } from "../db/store.ts";
import { Settings } from "../settings/settings.ts";
import { ChatGptKeys, mountLogins } from "./logins.ts";
import * as loopbackModule from "./loopback-callback.ts";
import { PluginCredentials } from "./plugin-credentials.ts";
import { Vault } from "./vault.ts";

const TENANT_ID = "ws-oauth-test";
const originalFetch = globalThis.fetch;
const originalHfClientId = env.HF_OAUTH_CLIENT_ID;
const originalSingleUser = env.BUILDER_SINGLE_USER;
const tempDirs: string[] = [];

function sha256Base64Url(input: string): string {
  return createHash("sha256")
    .update(input)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function makeIsolatedEnv(): Promise<{
  store: Store;
  vault: Vault;
  router: Router;
  settings: Settings;
  cookie: string;
}> {
  const dir = await mkdtemp(join(tmpdir(), "builder-oauth-pkce-"));
  tempDirs.push(dir);
  const readSpy = spyOn(dbModule, "readDoc").mockResolvedValue(undefined);
  try {
    const store = await Store.open();
    store.state.workspaces.push({
      id: TENANT_ID,
      name: "OAuth Test",
      ownerId: SINGLE_USER.id,
      createdAt: new Date().toISOString(),
    });
    store.save = async () => {};
    store.saveState = async (mutate) => {
      mutate(store.state);
    };
    const vault = await Vault.open(join(dir, "vault.key"));
    vault.save = async () => {};
    const pluginCredentials = await PluginCredentials.open(
      vault,
      new URL("http://127.0.0.1:8100"),
    );
    const router = new Router(store);
    mountAuth(router, store);
    const settings = new Settings(
      store,
      vault,
      new ChatGptKeys(vault),
      pluginCredentials,
    );
    mountLogins(router, vault, store);
    const cookie =
      createLocalSessionCookie(new Request("http://127.0.0.1/")).split(
        ";",
      )[0] ?? "";
    return { store, vault, router, settings, cookie };
  } finally {
    readSpy.mockRestore();
  }
}

async function pollLogin(
  router: Router,
  cookie: string,
  loginId: string,
): Promise<{
  status: string;
  credentialId?: string;
  providerId?: string;
  profileId?: string;
  message?: string;
}> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const res = await router.handle(
      new Request(
        `http://127.0.0.1/api/tenants/${TENANT_ID}/oauth-logins/${loginId}`,
        {
          headers: { cookie },
        },
      ),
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

beforeAll(() => {
  env.BUILDER_SINGLE_USER = true;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalHfClientId === undefined) delete env.HF_OAUTH_CLIENT_ID;
  else env.HF_OAUTH_CLIENT_ID = originalHfClientId;
});

afterAll(async () => {
  env.BUILDER_SINGLE_USER = originalSingleUser;
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("OpenRouter OAuth PKCE login", () => {
  test("exchanges code with S256 verifier, seals key in Vault, and auto-creates default profile", async () => {
    const { router, settings, cookie } = await makeIsolatedEnv();

    let capturedExchange:
      | {
          code?: string;
          code_verifier?: string;
          code_challenge_method?: string;
        }
      | undefined;
    globalThis.fetch = (async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : String(input instanceof URL ? input : input.url);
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
    const started = (await startRes?.json()) as {
      loginId: string;
      authorizeUrl: string;
    };
    const authUrl = new URL(started.authorizeUrl);
    expect(authUrl.origin + authUrl.pathname).toBe(
      "https://openrouter.ai/auth",
    );
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    const challenge = authUrl.searchParams.get("code_challenge");
    const state = authUrl.searchParams.get("state");
    const callbackUrl = authUrl.searchParams.get("callback_url");
    expect(challenge).toBeTruthy();
    expect(state).toBeTruthy();
    expect(callbackUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback\?state=/);
    const parsedCallback = new URL(callbackUrl ?? "");
    expect(parsedCallback.searchParams.get("state")).toBe(state);

    const cbRes = await originalFetch(`${callbackUrl}&code=or-auth-code-xyz`);
    expect(cbRes.status).toBe(200);

    const done = await pollLogin(router, cookie, started.loginId);
    expect(done.status).toBe("completed");
    expect(done.credentialId).toBeTruthy();
    expect(done.providerId).toBe("openrouter");
    expect(done.profileId).toBe("openrouter_default");

    expect(capturedExchange?.code).toBe("or-auth-code-xyz");
    expect(capturedExchange?.code_challenge_method).toBe("S256");
    expect(capturedExchange?.code_verifier).toBeTruthy();
    expect(sha256Base64Url(capturedExchange?.code_verifier ?? "")).toBe(
      challenge ?? "",
    );

    const catalog = settings.catalog(TENANT_ID);
    expect(catalog.automaticProfile).toBe("openrouter_default");
    const model = await settings.modelFor(TENANT_ID, "openrouter_default");
    expect(model?.provider).toBe("openai-compatible");
    expect(model?.baseURL).toBe("https://openrouter.ai/api/v1");
    expect(model?.key).toBe("sk-or-test-key-12345");
  });
});

describe("ChatGPT OAuth PKCE login", () => {
  test("listens at OpenAI's registered callback address and proves its challenge", async () => {
    const { router, cookie } = await makeIsolatedEnv();
    // Port 1455 can be busy on a developer's machine, so the callback server is replaced.
    const listen = spyOn(
      loopbackModule,
      "startLoopbackCallback",
    ).mockResolvedValue({
      port: 1455,
      waitForCode: async () => "chatgpt-code",
      close: () => {},
    });
    let tokenForm: URLSearchParams | undefined;
    globalThis.fetch = (async (_input, init) => {
      tokenForm = new URLSearchParams(await new Response(init?.body).text());
      return Response.json({ access_token: "access" });
    }) as typeof fetch;
    try {
      const res = await router.handle(
        new Request(`http://127.0.0.1/api/tenants/${TENANT_ID}/oauth-logins`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie },
          body: JSON.stringify({ provider: "chatgpt" }),
        }),
      );
      const started = (await res?.json()) as {
        loginId: string;
        authorizeUrl: string;
      };
      const sent = new URL(started.authorizeUrl).searchParams;
      expect(sent.get("redirect_uri")).toBe(
        "http://localhost:1455/auth/callback",
      );
      expect(listen).toHaveBeenCalledWith({
        port: 1455,
        path: "/auth/callback",
        state: sent.get("state") ?? "",
        label: "ChatGPT",
      });
      const done = await pollLogin(router, cookie, started.loginId);
      expect(done.status).toBe("completed");
      expect(sha256Base64Url(tokenForm?.get("code_verifier") ?? "")).toBe(
        sent.get("code_challenge") ?? "",
      );
    } finally {
      listen.mockRestore();
    }
  });
});

describe("Hugging Face OAuth PKCE login", () => {
  test("returns a clear error when HF_OAUTH_CLIENT_ID is unset", async () => {
    delete env.HF_OAUTH_CLIENT_ID;
    const { router, cookie } = await makeIsolatedEnv();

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

  test("succeeds when HF_OAUTH_CLIENT_ID is set and creates huggingface_default profile", async () => {
    env.HF_OAUTH_CLIENT_ID = "hf-client-test-id";
    const { router, vault, settings, cookie } = await makeIsolatedEnv();

    let tokenForm: URLSearchParams | undefined;
    let tokenRedirect: string | undefined;
    globalThis.fetch = (async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : String(input instanceof URL ? input : input.url);
      if (url === "https://huggingface.co/oauth/token") {
        tokenRedirect = init?.redirect;
        tokenForm = new URLSearchParams(await new Response(init?.body).text());
        return new Response(
          JSON.stringify({
            access_token: "hf_oauth_access_token_999",
            refresh_token: "hf_refresh_999",
            expires_in: 3600,
          }),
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
    const started = (await startRes?.json()) as {
      loginId: string;
      authorizeUrl: string;
    };
    const authUrl = new URL(started.authorizeUrl);
    expect(authUrl.origin + authUrl.pathname).toBe(
      "https://huggingface.co/oauth/authorize",
    );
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

    expect(tokenRedirect).toBe("manual");
    expect(tokenForm?.get("grant_type")).toBe("authorization_code");
    expect(tokenForm?.get("client_id")).toBe("hf-client-test-id");
    expect(tokenForm?.get("code")).toBe("hf-auth-code-abc");
    expect(tokenForm?.get("redirect_uri")).toBe(redirectUri);
    expect(sha256Base64Url(tokenForm?.get("code_verifier") ?? "")).toBe(
      challenge ?? "",
    );
    const saved = vault.data.credentials.find(
      ({ id }) => id === done.credentialId,
    );
    expect(await vault.refreshOf(TENANT_ID, saved?.id ?? "")).toBe(
      "hf_refresh_999",
    );
    const lifetime = Date.parse(saved?.expiresAt ?? "") - Date.now();
    expect(lifetime).toBeGreaterThan(3_590_000);
    expect(lifetime).toBeLessThanOrEqual(3_600_000);

    const model = await settings.modelFor(TENANT_ID, "huggingface_default");
    expect(model?.provider).toBe("openai-compatible");
    expect(model?.baseURL).toBe("https://router.huggingface.co/v1");
    expect(model?.key).toBe("hf_oauth_access_token_999");
  });
});
