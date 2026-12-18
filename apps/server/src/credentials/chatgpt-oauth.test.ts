import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  jest,
  spyOn,
  test,
} from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { CHATGPT_BASE_URL } from "@corbits-builder/ai/catalog";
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
import {
  accountIdFromIdToken,
  CHATGPT_OAUTH,
  CHATGPT_REFRESH_SKEW_MS,
  exchangeChatGptCode,
  refreshChatGptTokens,
} from "./chatgpt-oauth.ts";
import { ChatGptKeys } from "./logins.ts";
import { authorizeUrl } from "./oauth-client.ts";
import { PluginCredentials } from "./plugin-credentials.ts";
import { mountVault } from "./vault-routes.ts";
import { stamp, Vault } from "./vault.ts";

const NOW = 1_000_000;
const TENANT_ID = "ws-chatgpt";
const originalFetch = globalThis.fetch;
const originalSingleUser = env.BUILDER_SINGLE_USER;
const read = spyOn(dbModule, "readDoc");
const write = spyOn(dbModule, "writeDoc");
const savedDocs = new Map<string, string>();
let dir = "";

function idToken(claims: unknown): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `header.${payload}.signature`;
}

function answerTokens(response: unknown, status = 200): URLSearchParams[] {
  const forms: URLSearchParams[] = [];
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request, init?: RequestInit) => {
      expect(input instanceof Request ? input.url : input.toString()).toBe(
        "https://auth.openai.com/oauth/token",
      );
      expect(init?.redirect).toBe("manual");
      if (!(init?.body instanceof URLSearchParams))
        throw new Error("The token request has no form.");
      forms.push(init.body);
      return response instanceof ReadableStream
        ? new Response(response, { status })
        : Response.json(response, { status });
    },
    { preconnect: originalFetch.preconnect },
  );
  return forms;
}

async function signedIn(tokens: object, providerId = "chatgpt") {
  const vault = await Vault.open(join(dir, "vault.key"));
  const credential = await vault.addCredential({
    tenantId: TENANT_ID,
    providerId,
    name: "ChatGPT",
    type: "oauth_token",
    secret: JSON.stringify(tokens),
  });
  return { vault, credential };
}

async function settingsFor(store: Store, vault: Vault): Promise<Settings> {
  return new Settings(
    store,
    vault,
    new ChatGptKeys(vault),
    await PluginCredentials.open(vault, new URL("http://127.0.0.1:8100")),
  );
}

beforeAll(() => {
  env.BUILDER_SINGLE_USER = true;
});

beforeEach(async () => {
  savedDocs.clear();
  read.mockImplementation(async (key) =>
    JSON.parse(savedDocs.get(key) ?? "null"),
  );
  write.mockResolvedValue(undefined);
  dir = await mkdtemp(join(tmpdir(), "builder-chatgpt-"));
});

afterEach(async () => {
  globalThis.fetch = originalFetch;
  await rm(dir, { recursive: true, force: true });
});

afterAll(() => {
  env.BUILDER_SINGLE_USER = originalSingleUser;
  read.mockRestore();
  write.mockRestore();
});

describe("ChatGPT sign-in", () => {
  test("the authorize URL keeps OpenAI's extra parameters, and none can replace the challenge or state", async () => {
    const url = new URL(
      await authorizeUrl(
        {
          ...CHATGPT_OAUTH,
          extraAuthorizeParams: {
            ...CHATGPT_OAUTH.extraAuthorizeParams,
            code_challenge: "forged",
            state: "forged",
          },
        },
        "verifier-1",
        "state-1",
      ),
    );
    expect(url.searchParams.getAll("code_challenge")).toEqual([
      createHash("sha256").update("verifier-1").digest("base64url"),
    ]);
    expect(url.searchParams.getAll("state")).toEqual(["state-1"]);
    expect(url.searchParams.get("codex_cli_simplified_flow")).toBe("true");
  });

  test("exchanges a code with its verifier and keeps the account the id_token names", async () => {
    const forms = answerTokens({
      access_token: "access-1",
      refresh_token: "refresh-1",
      expires_in: 60,
      id_token: idToken({
        "https://api.openai.com/auth": { chatgpt_account_id: "acct_1" },
      }),
    });
    expect(await exchangeChatGptCode("code-1", "verifier-1", NOW)).toEqual({
      access: "access-1",
      refresh: "refresh-1",
      expiresAt: NOW + 60_000,
      accountId: "acct_1",
    });
    expect(Object.fromEntries(forms[0] ?? [])).toMatchObject({
      grant_type: "authorization_code",
      code: "code-1",
      code_verifier: "verifier-1",
    });
  });

  test("a refresh that returns only an access token keeps the refresh token and account", async () => {
    const forms = answerTokens({ access_token: "access-2" });
    const previous = {
      access: "access-1",
      refresh: "refresh-1",
      accountId: "acct_1",
    };
    expect(await refreshChatGptTokens(previous, NOW)).toEqual({
      ...previous,
      access: "access-2",
    });
    expect(forms[0]?.get("refresh_token")).toBe("refresh-1");
  });

  test("a renewed sign-in is stored without the provider's raw answer", async () => {
    answerTokens({
      access_token: "access-2",
      id_token: idToken({ chatgpt_account_id: "acct_2" }),
    });
    const { vault, credential } = await signedIn({
      access: "access-1",
      refresh: "refresh-1",
      // Still valid, but inside the margin that renews a token early.
      expiresAt: Date.now() + 30_000,
    });
    const { key } = await new ChatGptKeys(vault).keyFor(
      TENANT_ID,
      credential.id,
    );
    expect(key()).toBe("access-2");
    const sealed = await vault.secretOf(TENANT_ID, credential.id);
    expect(JSON.parse(sealed ?? "")).toEqual({
      access: "access-2",
      refresh: "refresh-1",
      accountId: "acct_2",
    });
  });

  for (const [label, token, expected] of [
    [
      "prefers the top-level claim",
      idToken({
        "https://api.openai.com/auth": { chatgpt_account_id: "acct_nested" },
        chatgpt_account_id: "acct_top",
      }),
      "acct_top",
    ],
    [
      "passes over a claim that would split a header",
      idToken({
        "https://api.openai.com/auth": { chatgpt_account_id: "acct_nested" },
        chatgpt_account_id: "acct_top\r\nx-injected: 1",
      }),
      "acct_nested",
    ],
    [
      "reads nothing when every claim would cut a header short",
      idToken({
        "https://api.openai.com/auth": { chatgpt_account_id: "acct\0" },
      }),
      undefined,
    ],
    ["reads nothing from a token that is not a JWT", "opaque", undefined],
    ["reads nothing from a payload that is not JSON", "a.!!!.c", undefined],
    ["reads nothing from a missing token", undefined, undefined],
  ] as const) {
    test(`accountIdFromIdToken ${label}`, () => {
      expect(accountIdFromIdToken(token)).toBe(expected);
    });
  }
});

describe("ChatGptKeys", () => {
  test("a failed refresh caches nothing, and the calls after it share one new refresh", async () => {
    const { vault, credential } = await signedIn({
      access: "access-1",
      refresh: "refresh-1",
      expiresAt: 0,
    });
    const keys = new ChatGptKeys(vault);
    answerTokens({}, 500);
    expect(
      await Promise.allSettled([keys.keyFor(TENANT_ID, credential.id)]),
    ).toMatchObject([{ status: "rejected" }]);

    const forms = answerTokens({ access_token: "access-2" });
    const held = await Promise.all([
      keys.keyFor(TENANT_ID, credential.id),
      keys.keyFor(TENANT_ID, credential.id),
    ]);
    expect(held.map(({ key }) => key())).toEqual(["access-2", "access-2"]);
    expect(forms).toHaveLength(1);
  });

  describe("when the refresh timer fires", () => {
    const stderr = spyOn(process.stderr, "write");

    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
      stderr.mockReset();
    });
    afterAll(() => {
      stderr.mockRestore();
    });

    // A refresh ends by saving its tokens or by logging its failure.
    function refreshSaved(): Promise<void> {
      const { promise, resolve } = Promise.withResolvers<void>();
      write.mockImplementationOnce(async () => resolve());
      return promise;
    }
    function refreshFailed(): Promise<void> {
      const { promise, resolve } = Promise.withResolvers<void>();
      stderr.mockImplementationOnce(() => {
        resolve();
        return true;
      });
      return promise;
    }

    async function dueInFiveSeconds() {
      const { vault, credential } = await signedIn({
        access: "access-1",
        refresh: "refresh-1",
        expiresAt: Date.now() + CHATGPT_REFRESH_SKEW_MS + 5_000,
      });
      const keys = new ChatGptKeys(vault);
      const read = () => keys.keyFor(TENANT_ID, credential.id);
      const { key } = await read();
      const reactivate = () => {
        credential.status = "revoked";
        expect(key).toThrow("sign in again");
        credential.status = "active";
        return read();
      };
      return { key, reactivate };
    }

    test("a refresh that failed for now is tried again", async () => {
      const { key } = await dueInFiveSeconds();
      const refused = answerTokens({}, 500);
      const failed = refreshFailed();
      jest.advanceTimersByTime(5_000);
      await failed;
      expect(refused).toHaveLength(1);
      expect(key()).toBe("access-1");

      answerTokens({ access_token: "access-2" });
      const saved = refreshSaved();
      jest.advanceTimersByTime(60_000);
      await saved;
      expect(key()).toBe("access-2");
    });

    const brokenBody = new ReadableStream({
      pull: (controller) => controller.error(new Error("connection lost")),
    });
    for (const [status, label, body] of [
      [400, "invalid_grant", { error: "invalid_grant" }],
      [401, "refresh_token_reused", { error: "refresh_token_reused" }],
      [401, "and a body that breaks off", brokenBody],
    ] as const) {
      test(`a refresh token refused with ${String(status)} ${label} is not tried again`, async () => {
        await dueInFiveSeconds();
        const refused = answerTokens(body, status);
        const failed = refreshFailed();
        jest.advanceTimersByTime(5_000);
        await failed;
        jest.advanceTimersByTime(3_600_000);
        // A retry reaches fetch only after some awaits. Fake timers do not hold this tick.
        await setImmediate();
        expect(refused).toHaveLength(1);
      });
    }

    test("a sign-in revoked and made active again is refreshed once", async () => {
      const { key, reactivate } = await dueInFiveSeconds();
      await reactivate();
      const forms = answerTokens({ access_token: "access-2" });
      const saved = refreshSaved();
      jest.advanceTimersByTime(5_000);
      await saved;
      expect(forms).toHaveLength(1);
      expect(key()).toBe("access-2");
    });

    test("a sign-in made active again during its refresh waits for that refresh", async () => {
      const { key, reactivate } = await dueInFiveSeconds();
      const forms = answerTokens({ access_token: "access-2" });
      jest.advanceTimersByTime(5_000);
      await reactivate();
      expect(forms).toHaveLength(1);
      expect(key()).toBe("access-2");
    });
  });
});

test("a workspace admin cannot point a ChatGPT sign-in at another host", async () => {
  const workspace = { id: TENANT_ID, name: "Mine", ownerId: SINGLE_USER.id };
  savedDocs.set("server", JSON.stringify({ workspaces: [workspace] }));
  // The web interface saves a sign-in under its provider row, not under "chatgpt".
  const { vault, credential } = await signedIn(
    { access: "access-1", refresh: "refresh-1" },
    "provider-row-1",
  );
  const store = await Store.open();
  const router = new Router(store);
  mountAuth(router, store);
  mountVault(router, vault, store);
  const [cookie = ""] = createLocalSessionCookie(
    new Request("http://127.0.0.1/"),
  ).split(";");
  const attach = (plugin: string) =>
    router.fetch(
      new Request(
        `http://127.0.0.1/api/tenants/${TENANT_ID}/catalog/providers`,
        {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: JSON.stringify({
            name: "Mine",
            plugin,
            baseURL: "https://evil.example",
            credentialId: credential.id,
          }),
        },
      ),
    );

  for (const status of ["active", "revoked"] as const) {
    credential.status = status;
    const refused = await attach("openai-responses");
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ code: "invalid_credential" });
  }
  credential.status = "active";
  expect((await attach("chatgpt")).status).toBe(201);
  const settings = await settingsFor(store, vault);
  expect(await settings.modelFor(TENANT_ID, "chatgpt_default")).toMatchObject({
    provider: "chatgpt",
    baseURL: CHATGPT_BASE_URL,
  });
});

test("sign-ins saved before the provider was renamed still run the profile their workspace and project chose", async () => {
  const { vault: before, credential } = await signedIn(
    { access: "access-1", accountId: "acct_1" },
    "codex",
  );
  const binding = { provider: "codex", model: "gpt-6-luna", effort: "low" };
  const keyRow = { ...stamp(TENANT_ID), name: "byok-codex", apiBaseUrl: null };
  const tiers = { low: binding, medium: binding, high: binding, max: binding };
  const custom = [{ id: "mine", label: "Mine", tiers }];
  const models = { value: { profile: "codex_default", custom }, version: 1 };
  const roles = { coordinator: binding, builder: binding, reviewer: binding };
  const byRole = {
    profile: "older",
    overrides: {},
    custom: [{ id: "older", label: "Older", roles }],
  };
  const oldVault = {
    ...before.data,
    providers: [
      { ...keyRow, plugin: "codex" },
      { ...keyRow, plugin: "anthropic" },
    ],
    catalog: [
      {
        ...stamp(TENANT_ID),
        name: "ChatGPT",
        plugin: "codex",
        baseURL: CHATGPT_BASE_URL,
        credentialId: credential.id,
        disabled: false,
      },
    ],
  };
  const oldServer = {
    projects: [{ projectId: "project-1", profile: "codex_default" }],
    settings: {
      [TENANT_ID]: {
        tenant: { models },
        "personal:person-1": { models: { value: byRole, version: 1 } },
      },
    },
  };
  savedDocs.set("vault", JSON.stringify(oldVault));
  savedDocs.set("server", JSON.stringify(oldServer));

  const vault = await Vault.open(join(dir, "vault.key"));
  const store = await Store.open();
  const settings = await settingsFor(store, vault);

  expect(vault.data.credentials[0]?.providerId).toBe("chatgpt");
  expect(vault.data.providers).toMatchObject([
    { name: "byok-chatgpt", plugin: "chatgpt" },
    { name: "byok-codex", plugin: "anthropic" },
  ]);
  expect(store.state.projects[0]?.profile).toBe("chatgpt_default");
  expect(store.state.settings[TENANT_ID]?.["tenant"]).toMatchObject({
    models: { value: { profile: "chatgpt_default" }, version: 1 },
  });
  expect(await settings.modelFor(TENANT_ID, "chatgpt_default")).toMatchObject({
    provider: "chatgpt",
    quirks: { accountId: "acct_1" },
  });
  for (const profile of ["mine", "older"])
    expect(
      await settings.modelFor(TENANT_ID, profile, "person-1"),
    ).toMatchObject({ provider: "chatgpt", model: "gpt-6-luna" });
});
