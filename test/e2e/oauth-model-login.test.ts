import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type } from "arktype";
import { sql } from "drizzle-orm";
import { createProductApiClient } from "@corbits-builder/client";
import { createHubRuntime } from "@corbits-builder/hub/app";
import {
  readHubEnvironment,
  readMigrationEnvironment,
} from "@corbits-builder/hub/environment";
import { migrateDatabase } from "@corbits-builder/hub/migrate";
import type { ModelChoice } from "@corbits-builder/schemas/models";
import { createTestDatabase, openTestDb } from "./support/database.ts";
import { signUpPerson } from "./support/hub.ts";

const jwt = (claims: object) =>
  [{ alg: "none" }, claims]
    .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
    .join(".") + ".signature";

const CredentialRow = type({
  id: "string",
  owner_user_id: "string | null",
  kind: "string",
  sealed_material: "string",
  metadata: "Record<string, unknown>",
});

// Everything a "Sign in with ChatGPT" / "Sign in with xAI" does after the person approves on the
// provider's consent screen, through the real hub API on real Postgres. Only the two token
// endpoints are faked; the redirect is the request the browser makes to the loopback callback.
test("ChatGPT and xAI logins are providers a profile binds roles to, and a project's runs call them with the login's token", async () => {
  const database = await createTestDatabase("e2e");
  const db = openTestDb(database.connection);
  const directory = await mkdtemp(join(tmpdir(), "builder-e2e-oauth-login-"));
  const tokens = {
    codex: jwt({
      sub: "codex-user",
      "https://api.openai.com/auth": { chatgpt_account_id: "acct-e2e" },
    }),
    xai: jwt({ sub: "xai-user-e2e" }),
  };
  const origin = "http://127.0.0.1:1";
  const environment: Record<string, string> = {
    ...database.env,
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    // Never bound: requests go straight to the app.
    PORT: "1",
    BETTER_AUTH_BASE_URL: origin,
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    SERVER_PROVIDER_KEYS: "false",
    HUB_DATA_DIR: join(directory, "hub"),
  };
  const realFetch = globalThis.fetch;
  const tokenEndpoints = {
    codex: "https://auth.openai.com/oauth/token",
    xai: "https://auth.x.ai/oauth2/token",
  } as const;
  const exchanges: string[] = [];
  // Replaced before the hub starts, which takes the fetch its logins exchange codes with.
  globalThis.fetch = (async (
    input: Request | URL | string,
    init?: RequestInit,
  ) => {
    const url = String(input instanceof Request ? input.url : input);
    const provider = (["codex", "xai"] as const).find((plugin) =>
      url.startsWith(tokenEndpoints[plugin]),
    );
    if (!provider) return realFetch(input, init);
    const body = new URLSearchParams(String(init?.body));
    exchanges.push(
      `${provider}:${body.get("grant_type")}:${body.get("code")}:${Boolean(body.get("code_verifier"))}`,
    );
    return Response.json({
      access_token: tokens[provider],
      refresh_token: `${provider}-refresh`,
      expires_in: 3600,
      ...(provider === "codex" ? { id_token: tokens.codex } : {}),
    });
  }) as typeof fetch;
  let runtime: Awaited<ReturnType<typeof createHubRuntime>> | undefined;
  try {
    await migrateDatabase(readMigrationEnvironment(environment));
    runtime = await createHubRuntime(readHubEnvironment(environment));
    const app = runtime.app;
    const responses: string[] = [];
    const send = async (request: Request) => {
      const response = await app.fetch(request);
      responses.push(await response.clone().text());
      return response;
    };
    const { cookie, userId } = await signUpPerson(
      send,
      origin,
      `oauth-${randomUUID()}@example.invalid`,
      randomBytes(16).toString("hex"),
      "OAuth e2e",
    );
    const client = createProductApiClient({
      baseUrl: origin,
      headers: { cookie, origin },
      fetch: send,
    });
    const { id: tenantId } = await client.createWorkspace({
      name: "OAuth e2e",
    });
    const authorize = {
      codex: {
        host: "auth.openai.com",
        redirect: "http://localhost:1455/auth/callback",
      },
      xai: { host: "auth.x.ai", redirect: "http://127.0.0.1:1456/callback" },
    } as const;
    const credentialIds: Record<string, string> = {};
    for (const plugin of ["codex", "xai"] as const) {
      const connection = `Builder ${plugin} login`;
      const login = await client.startModelLogin(tenantId, plugin, connection);
      const url = new URL(login.authorizeUrl);
      expect(url.host).toBe(authorize[plugin].host);
      expect(url.searchParams.get("redirect_uri")).toBe(
        authorize[plugin].redirect,
      );
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      expect(await client.modelLogin(tenantId, login.loginId)).toEqual({
        status: "pending",
      });
      // What the browser does once the person approves: the provider redirects to the loopback.
      const callback = new URL(authorize[plugin].redirect);
      callback.searchParams.set("code", `${plugin}-code`);
      callback.searchParams.set("state", url.searchParams.get("state")!);
      expect((await realFetch(callback)).status).toBe(200);
      let state = await client.modelLogin(tenantId, login.loginId);
      for (let i = 0; i < 100 && state.status === "pending"; i++) {
        await Bun.sleep(20);
        state = await client.modelLogin(tenantId, login.loginId);
      }
      if (state.status !== "completed")
        throw new Error(`${plugin} login did not complete`);
      credentialIds[plugin] = state.credentialId;
      await client.finishModelLogin(
        tenantId,
        plugin,
        state.credentialId,
        connection,
      );
    }
    expect(exchanges).toEqual([
      "codex:authorization_code:codex-code:true",
      "xai:authorization_code:xai-code:true",
    ]);

    // The tenant holds each login, sealed.
    const rows = CredentialRow.array().assert(
      await db.execute(
        sql`select id, owner_user_id, kind, sealed_material, metadata from credential where id in (${sql.join(
          Object.values(credentialIds).map((id) => sql`${id}`),
          sql`, `,
        )})`,
      ),
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.owner_user_id).toBeNull();
      expect(row.kind).toBe("oauth");
      for (const token of Object.values(tokens))
        expect(row.sealed_material).not.toContain(token);
    }

    const catalog = await client.modelCatalog(tenantId);
    const listed = Object.fromEntries(
      catalog.providers.map((entry) => [entry.id, entry]),
    );
    expect(catalog.providers.map((entry) => [entry.id, entry.kind])).toEqual([
      ["openai", "api_key"],
      ["anthropic", "api_key"],
      ["google", "api_key"],
      ["xai-api", "api_key"],
      ["codex", "login"],
      ["xai", "login"],
    ]);
    for (const plugin of ["codex", "xai"])
      expect(
        listed[plugin]!.connections.map((connection) => connection.status),
      ).toEqual(["connected"]);
    expect(listed.codex!.models.map((entry) => entry.id)).toContain(
      "gpt-5.6-sol",
    );
    expect(listed.xai!.models.map((entry) => entry.id)).toContain("grok-4.7");
    // Two logins and no choice: the person picks a profile before a coordinator starts.
    expect(catalog.unresolved?.code).toBe("model_profile_required");
    const keyTest = await send(
      new Request(`${origin}/api/tenants/${tenantId}/settings/providers/test`, {
        method: "POST",
        headers: { cookie, origin, "content-type": "application/json" },
        body: JSON.stringify({
          plugin: "codex",
          baseURL: listed.codex!.baseURL,
          secret: "not-a-key",
        }),
      }),
    );
    expect(keyTest.status).toBe(400);
    expect(((await keyTest.json()) as { code: string }).code).toBe(
      "provider_signs_in",
    );

    const logins: ModelChoice = {
      profile: "logins",
      custom: [
        {
          id: "logins",
          label: "Logins",
          tiers: {
            low: { provider: "codex", model: "gpt-6-luna", effort: "low" },
            medium: { provider: "xai", model: "grok-4.7", effort: "low" },
            high: { provider: "codex", model: "gpt-5.6-sol", effort: "max" },
            max: { provider: "codex", model: "gpt-6-sol", effort: "high" },
          },
        },
      ],
    };
    const mine = await client.personalSettings(tenantId);
    const saved = await client.savePersonalSettings(tenantId, {
      command: "save_settings",
      idempotencyKey: randomUUID(),
      fields: {
        models: {
          value: logins,
          baseVersion: mine.fields.models?.version ?? 0,
        },
      },
    });
    expect(saved.savedFields).toEqual(["models"]);
    expect(
      (await client.personalSettings(tenantId)).fields.models?.value ?? null,
    ).toEqual(logins);

    // A project created on the profile: each role's model call goes to the login its tier names,
    // with the login's access token and the account its backend wants named.
    const projectId = `p-${randomUUID().replaceAll("-", "")}`;
    await client.mutateProject(tenantId, projectId, {
      mutationId: `mut-create-${projectId}`,
      idempotencyKey: `idem-create-${projectId}`,
      command: "create_project",
      payload: { title: "OAuth e2e", profile: "logins" },
    });
    const { models } = runtime.services;
    expect(await models.bind(projectId, userId, "role/coder")).toMatchObject({
      kind: "codex",
      model: "gpt-5.6-sol",
      baseUrl: "https://chatgpt.com/backend-api",
      credential: {
        type: "bearer",
        value: tokens.codex,
        accountId: "acct-e2e",
      },
    });
    expect(await models.bind(projectId, userId, "coordinator")).toMatchObject({
      kind: "xai",
      model: "grok-4.7",
      baseUrl: "https://cli-chat-proxy.grok.com/v1",
      credential: {
        type: "bearer",
        value: tokens.xai,
        accountId: "xai-user-e2e",
      },
    });

    for (const body of responses)
      for (const secret of [
        ...Object.values(tokens),
        "codex-refresh",
        "xai-refresh",
      ])
        expect(body.includes(secret)).toBe(false);
  } finally {
    globalThis.fetch = realFetch;
    await runtime?.close();
    await db.close();
    await database.drop();
    await rm(directory, { recursive: true, force: true });
  }
}, 180_000);
