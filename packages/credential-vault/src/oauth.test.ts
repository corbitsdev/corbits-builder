import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import {
  createEnvKeyCipher,
  createVault,
  type CredentialCipher,
  type Vault,
} from "./index.ts";
import {
  baseTokensFromResponse,
  buildAuthorizeUrl,
  createOAuthRefreshStore,
  createRefreshTicker,
  exchangeCode,
  generatePkce,
  mountOAuthLogin,
  OAUTH_PROVIDER_METADATA_KEY,
  OAuthMissingRefreshTokenError,
  OAuthTokenEndpointError,
  refreshTokenRequest,
  registerMcpClient,
  type BaseTokens,
  type FetchLike,
  type OAuthClientConfig,
  type OAuthLoginProvider,
} from "./oauth.ts";
import { credential } from "./schema.ts";
import { openTestDatabase, type TestDatabase } from "./test-database.ts";

const PG_TEST_URL = process.env["PG_TEST_URL"];

const config: OAuthClientConfig = {
  clientId: "client-1",
  authorizeUrl: "https://auth.example/authorize?audience=api",
  tokenUrl: "https://auth.example/token",
  redirectUri: "http://127.0.0.1:1455/auth/callback",
  scopes: ["openid", "", "offline_access"],
  extraAuthorizeParams: { prompt: "login", state: "forged" },
  tokenTimeoutMs: 5000,
};

// A token endpoint that answers each call with the next response and records what it was sent.
function tokenEndpoint(...responses: Response[]) {
  const sent: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl = ((url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), init });
    const next = responses.shift();
    return next === undefined
      ? Promise.reject(new Error("no response left"))
      : Promise.resolve(next);
  }) as FetchLike;
  return { fetchImpl, sent };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("the authorization-code grant", () => {
  test("a PKCE challenge is the S256 of its verifier", () => {
    const pkce = generatePkce();
    expect(pkce.verifier).toHaveLength(43);
    expect(pkce.challenge).toBe(
      createHash("sha256").update(pkce.verifier).digest("base64url"),
    );
  });

  test("the authorize URL carries the grant's parameters, which extra parameters never replace", () => {
    const url = new URL(
      buildAuthorizeUrl(
        config,
        { verifier: "v", challenge: "c", method: "S256" },
        "state-1",
      ),
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      audience: "api",
      prompt: "login",
      response_type: "code",
      client_id: "client-1",
      redirect_uri: config.redirectUri,
      scope: "openid offline_access",
      code_challenge: "c",
      code_challenge_method: "S256",
      state: "state-1",
    });
  });

  test("exchanges a code without following redirects, and maps the answer", async () => {
    const { fetchImpl, sent } = tokenEndpoint(
      json({ access_token: "a1", refresh_token: "r1", expires_in: 60 }),
    );
    const response = await exchangeCode(
      config,
      "code-1",
      "verifier-1",
      fetchImpl,
    );
    expect(sent[0]?.init?.redirect).toBe("manual");
    expect(
      Object.fromEntries(new URLSearchParams(String(sent[0]?.init?.body))),
    ).toEqual({
      grant_type: "authorization_code",
      code: "code-1",
      client_id: "client-1",
      redirect_uri: config.redirectUri,
      code_verifier: "verifier-1",
    });
    expect(baseTokensFromResponse(response, 1000, undefined)).toEqual({
      access: "a1",
      refresh: "r1",
      expiresAt: 61_000,
    });
  });

  test("a refresh answer with no refresh token keeps the previous one", async () => {
    const { fetchImpl } = tokenEndpoint(
      json({ access_token: "a2", refresh_token: " " }),
    );
    const response = await refreshTokenRequest(config, "r1", fetchImpl);
    expect(baseTokensFromResponse(response, 0, "r1")).toEqual({
      access: "a2",
      refresh: "r1",
    });
  });

  test("an endpoint failure keeps its error code and nothing else of the body", async () => {
    const { fetchImpl } = tokenEndpoint(
      json(
        { error: "invalid_grant", error_description: "token SECRET revoked" },
        400,
      ),
      new Response(null, { status: 302, headers: { location: "https://x" } }),
    );
    const failure = await refreshTokenRequest(config, "r1", fetchImpl).catch(
      (caught: unknown) => caught,
    );
    expect(failure).toBeInstanceOf(OAuthTokenEndpointError);
    expect(failure).toMatchObject({ status: 400, detail: "invalid_grant" });
    expect(String(failure)).not.toContain("SECRET");
    expect(refreshTokenRequest(config, "r1", fetchImpl)).rejects.toMatchObject({
      detail: "redirect_refused",
    });
  });

  test("a blank refresh token is refused before anything is sent", async () => {
    const { fetchImpl, sent } = tokenEndpoint();
    expect(refreshTokenRequest(config, "  ", fetchImpl)).rejects.toBeInstanceOf(
      OAuthMissingRefreshTokenError,
    );
    expect(sent).toHaveLength(0);
  });

  test("registers a public client and reads back what was granted", async () => {
    const { fetchImpl, sent } = tokenEndpoint(
      json({ client_id: "registered", grant_types: ["authorization_code"] }),
      json({ error: "SECRET detail" }, 400),
    );
    expect(
      await registerMcpClient({
        registrationEndpoint: "https://auth.example/register",
        redirectUris: ["https://hub.example/api/oauth/callback"],
        clientName: "Builder",
        scope: "read",
        fetchImpl,
      }),
    ).toEqual({
      clientId: "registered",
      grantTypes: ["authorization_code"],
      scope: "read",
    });
    expect(JSON.parse(String(sent[0]?.init?.body))).toMatchObject({
      grant_types: ["authorization_code", "refresh_token"],
      token_endpoint_auth_method: "none",
    });
    const failure = await registerMcpClient({
      registrationEndpoint: "https://auth.example/register",
      redirectUris: ["https://hub.example/api/oauth/callback"],
      clientName: "Builder",
      fetchImpl,
    }).catch((caught: unknown) => caught);
    expect(String(failure)).toContain("status 400");
    expect(String(failure)).not.toContain("SECRET");
  });
});

const KEY = "03".repeat(32);

async function freePort() {
  const probe = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response(),
  });
  const { port } = probe;
  await probe.stop(true);
  if (port === undefined) throw new Error("the probe listened on no port");
  return port;
}

describe.skipIf(PG_TEST_URL === undefined)("OAuth on Postgres", () => {
  let database: TestDatabase;
  let cipher: CredentialCipher;
  let vault: Vault;

  beforeAll(async () => {
    database = await openTestDatabase(PG_TEST_URL ?? "", "oauth");
    cipher = createEnvKeyCipher(KEY);
    vault = createVault({ db: database.db, cipher });
  });
  afterAll(() => database.close());

  describe("mountOAuthLogin", () => {
    type Env = { Variables: { tenantId: string; userId: string } };

    async function harness(loginTtlMs?: number) {
      const port = await freePort();
      const exchanged: { code: string; verifier: string }[] = [];
      const provider: OAuthLoginProvider = {
        oauthConfig: {
          ...config,
          redirectUri: `http://127.0.0.1:${String(port)}/auth/callback`,
        },
        exchange: (code, verifier, now) => {
          exchanged.push({ code, verifier });
          return Promise.resolve({
            access: `access-${code}`,
            refresh: `refresh-${code}`,
            expiresAt: now + 3_600_000,
          });
        },
        metadata: () => ({ accountId: "acct-1" }),
      };
      const app = new Hono<Env>();
      app.use("*", async (c, next) => {
        c.set("tenantId", c.req.header("x-tenant") ?? "");
        c.set("userId", c.req.header("x-user") ?? "");
        await next();
      });
      const logins = mountOAuthLogin(app, {
        db: database.db,
        cipher,
        providers: { codex: provider },
        requireGrant: async (_c, next) => {
          await next();
        },
        caller: (c) => ({
          tenantId: c.get("tenantId"),
          userId: c.get("userId"),
        }),
        ...(loginTtlMs === undefined ? {} : { loginTtlMs }),
      });
      const as = (tenantId: string, userId: string) => ({
        start: (body: unknown) =>
          app.request("/oauth-logins", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-tenant": tenantId,
              "x-user": userId,
            },
            body: JSON.stringify(body),
          }),
        poll: (loginId: string) =>
          app.request(`/oauth-logins/${loginId}`, {
            headers: { "x-tenant": tenantId, "x-user": userId },
          }),
        cancel: (loginId: string) =>
          app.request(`/oauth-logins/${loginId}`, {
            method: "DELETE",
            headers: { "x-tenant": tenantId, "x-user": userId },
          }),
      });
      const redirect = (
        authorizeUrl: string,
        query: Record<string, string>,
      ) => {
        const url = new URL(provider.oauthConfig.redirectUri);
        const state = new URL(authorizeUrl).searchParams.get("state") ?? "";
        for (const [key, value] of Object.entries({ state, ...query }))
          url.searchParams.set(key, value);
        return fetch(url);
      };
      const settled = async (
        caller: ReturnType<typeof as>,
        loginId: string,
      ): Promise<Record<string, unknown>> => {
        for (let tries = 0; tries < 100; tries++) {
          const state = (await (await caller.poll(loginId)).json()) as Record<
            string,
            unknown
          >;
          if (state["status"] !== "pending") return state;
          await Bun.sleep(20);
        }
        throw new Error("the login never settled");
      };
      // Whether something else may listen on the provider's loopback port, as a login no longer does.
      const portFree = () => {
        try {
          Bun.serve({
            port,
            hostname: "127.0.0.1",
            fetch: () => new Response(),
          }).stop(true);
          return true;
        } catch {
          return false;
        }
      };
      return {
        as,
        redirect,
        settled,
        exchanged,
        portFree,
        close: logins.close,
      };
    }

    test("a finished sign-in stores the tokens as a tenant credential and answers only its id", async () => {
      const { as, redirect, settled, exchanged } = await harness();
      const person = as("tenant-login", "person-1");
      const started = await person.start({
        provider: "codex",
        providerId: "ignored",
        credentialName: "ChatGPT 1",
      });
      expect(started.status).toBe(201);
      const { loginId, authorizeUrl } = (await started.json()) as {
        loginId: string;
        authorizeUrl: string;
      };
      expect(JSON.stringify(await (await person.poll(loginId)).json())).toBe(
        '{"status":"pending"}',
      );

      // A redirect for another sign-in is refused and the login keeps waiting.
      const stray = new URL(authorizeUrl);
      stray.searchParams.set("state", "not-this-one");
      expect((await redirect(stray.toString(), { code: "x" })).status).toBe(
        400,
      );

      expect((await redirect(authorizeUrl, { code: "c1" })).status).toBe(200);
      const state = await settled(person, loginId);
      expect(state["status"]).toBe("completed");
      const credentialId = String(state["credentialId"]);

      const challenge = new URL(authorizeUrl).searchParams.get(
        "code_challenge",
      );
      expect(
        createHash("sha256")
          .update(exchanged[0]?.verifier ?? "")
          .digest("base64url"),
      ).toBe(challenge ?? "");

      expect(await vault.get(credentialId)).toMatchObject({
        tenantId: "tenant-login",
        ownerUserId: null,
        name: "ChatGPT 1",
        kind: "oauth",
        metadata: {
          accountId: "acct-1",
          [OAUTH_PROVIDER_METADATA_KEY]: "codex",
        },
      });
      expect(await vault.material(credentialId)).toMatchObject({
        kind: "oauth",
        accessToken: "access-c1",
        refreshToken: "refresh-c1",
        accountId: "acct-1",
      });
      expect((await as("tenant-login", "person-2").poll(loginId)).status).toBe(
        404,
      );

      // A tenant's credential is never replaced by a sign-in.
      const again = await person.start({
        provider: "codex",
        credentialName: "ChatGPT 1",
      });
      expect(again.status).toBe(409);
      expect(await again.json()).toMatchObject({
        error: { code: "credential_name_taken" },
      });
    });

    test("an open sign-in is resumed by its owner, refused to anyone else, and can be cancelled", async () => {
      const { as } = await harness();
      const person = as("tenant-resume", "person-1");
      const first = (await (
        await person.start({ provider: "codex", credentialName: "first" })
      ).json()) as { loginId: string; authorizeUrl: string };
      const resumed = await person.start({
        provider: "codex",
        credentialName: "first",
      });
      expect(resumed.status).toBe(200);
      expect(await resumed.json()).toEqual(first);
      expect(
        (
          await as("tenant-resume", "person-2").start({
            provider: "codex",
            credentialName: "other",
          })
        ).status,
      ).toBe(409);
      expect((await person.cancel(first.loginId)).status).toBe(204);
      expect(await (await person.poll(first.loginId)).json()).toEqual({
        status: "cancelled",
      });
      // The port is free again for the next sign-in.
      expect(
        (
          await as("tenant-resume", "person-2").start({
            provider: "codex",
            credentialName: "other",
          })
        ).status,
      ).toBe(201);
    });

    test("a sign-in nobody finishes ends once it has waited its time, freeing its port unasked", async () => {
      const { as, portFree } = await harness(100);
      const person = as("tenant-expiry", "person-1");
      const started = await person.start({
        provider: "codex",
        credentialName: "late",
      });
      expect(started.status).toBe(201);
      expect(portFree()).toBe(false);
      for (let tries = 0; !portFree() && tries < 50; tries++)
        await Bun.sleep(20);
      expect(portFree()).toBe(true);
    });

    test("closing cancels every pending sign-in", async () => {
      const { as, portFree, close } = await harness();
      const person = as("tenant-close", "person-1");
      const { loginId } = (await (
        await person.start({ provider: "codex", credentialName: "open" })
      ).json()) as { loginId: string };
      close();
      expect(portFree()).toBe(true);
      expect(await (await person.poll(loginId)).json()).toMatchObject({
        status: "failed",
      });
    });

    test("an unknown provider and a malformed body are refused", async () => {
      const { as } = await harness();
      const person = as("tenant-refused", "person-1");
      expect(
        (await person.start({ provider: "nope", credentialName: "x" })).status,
      ).toBe(404);
      expect((await person.start({ provider: "codex" })).status).toBe(400);
    });
  });

  describe("the refresher", () => {
    const soon = () => new Date(Date.now() + 60_000);

    const signedIn = (
      tenantId: string,
      provider: string,
      refreshToken?: string,
    ) =>
      vault.put({
        tenantId,
        name: crypto.randomUUID(),
        material: {
          kind: "oauth",
          accessToken: "a1",
          ...(refreshToken === undefined ? {} : { refreshToken }),
          accountId: "acct-0",
          expiresAt: soon(),
        },
        metadata: { [OAUTH_PROVIDER_METADATA_KEY]: provider, note: 1 },
      });

    function run(
      refresh: OAuthLoginProvider["refresh"],
      metadata?: OAuthLoginProvider["metadata"],
    ) {
      const refreshed: string[] = [];
      const errors: unknown[] = [];
      const store = createOAuthRefreshStore({ db: database.db, cipher });
      const ticker = createRefreshTicker(store, {
        providers: {
          codex: {
            oauthConfig: config,
            exchange: () => Promise.reject(new Error("unused")),
            ...(refresh === undefined ? {} : { refresh }),
            ...(metadata === undefined ? {} : { metadata }),
          },
        },
        intervalMs: 60_000,
        onRefreshed: ({ credentialId }) => {
          refreshed.push(credentialId);
        },
        onError: (error) => errors.push(error),
      });
      return { store, ticker, refreshed, errors };
    }

    async function oneTick(ticker: { start(): void; stop(): void }) {
      ticker.start();
      await Bun.sleep(300);
      ticker.stop();
    }

    test("renews a due token, keeping the refresh token when none is issued", async () => {
      const due = await signedIn("tenant-refresh", "codex", "r1");
      const sent: string[] = [];
      const { ticker, refreshed } = run(
        (secret, now) => {
          sent.push(secret);
          return Promise.resolve({ access: "a2", expiresAt: now + 3_600_000 });
        },
        () => ({ region: "eu" }),
      );
      await oneTick(ticker);
      expect(sent).toContain("r1");
      expect(refreshed).toContain(due.id);
      expect(await vault.material(due.id)).toMatchObject({
        accessToken: "a2",
        refreshToken: "r1",
        accountId: "acct-0",
      });
      const stored = await vault.get(due.id);
      expect(stored?.metadata).toEqual({
        [OAUTH_PROVIDER_METADATA_KEY]: "codex",
        note: 1,
        region: "eu",
      });
      expect(stored!.expiresAt!.getTime()).toBeGreaterThan(
        Date.now() + 3_000_000,
      );
    });

    test("a rejected refresh token marks the credential expired, so it stops resolving", async () => {
      const due = await signedIn("tenant-rejected", "codex", "dead");
      const { ticker, errors } = run(() =>
        Promise.reject(new OAuthTokenEndpointError(400, "invalid_grant")),
      );
      await oneTick(ticker);
      expect((await vault.get(due.id))?.status).toBe("expired");
      expect(errors.length).toBeGreaterThan(0);
      expect(await vault.resolve(["tenant-rejected"], due.name)).toBe(
        undefined,
      );
    });

    test("only a registered provider's credentials are due", async () => {
      const foreign = await signedIn("tenant-foreign", "someone-else", "r1");
      const { store } = run(() => Promise.reject(new Error("unused")));
      const due = await store.listDue(new Date(Date.now() + 600_000), [
        "codex",
      ]);
      expect(due.map(({ id }) => id)).not.toContain(foreign.id);
      expect(await store.listDue(new Date(Date.now() + 600_000), [])).toEqual(
        [],
      );
    });

    test("a credential held by one claim is skipped by another", async () => {
      const due = await signedIn("tenant-locked", "codex", "r1");
      const { store } = run(() => Promise.reject(new Error("unused")));
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      let entered: () => void = () => {};
      const inside = new Promise<void>((resolve) => (entered = resolve));
      const first = store.claim(due.id, async () => {
        entered();
        await held;
        return null;
      });
      await inside;
      let secondRan = false;
      expect(
        await store.claim(due.id, () => {
          secondRan = true;
          return Promise.resolve(null);
        }),
      ).toBe(false);
      expect(secondRan).toBe(false);
      release();
      expect(await first).toBe(false);
    });

    test("a lapsed token with nothing to renew it is marked expired", async () => {
      const lapsed = await vault.put({
        tenantId: "tenant-lapsed",
        name: "lapsed",
        material: {
          kind: "oauth",
          accessToken: "a1",
          expiresAt: new Date(Date.now() - 1000),
        },
        metadata: { [OAUTH_PROVIDER_METADATA_KEY]: "codex" },
      });
      const { ticker } = run((_secret, now) =>
        Promise.resolve<BaseTokens>({ access: "never", expiresAt: now }),
      );
      await oneTick(ticker);
      const [row] = await database.db
        .select({ status: credential.status })
        .from(credential)
        .where(eq(credential.id, lapsed.id));
      expect(row?.status).toBe("expired");
    });
  });
});
