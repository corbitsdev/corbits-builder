import {
  afterAll,
  afterEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { credentialProvider } from "@corbits-builder/plugin";
import * as localSession from "../auth/local-session.ts";
import * as dbModule from "../db/db.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { CALLBACK_PATH } from "./plugin-credentials-routes.ts";
import { PluginCredentials, Refused } from "./plugin-credentials.ts";
import { Vault } from "./vault.ts";

type RefreshFailure = [
  refresh: string | undefined,
  status: number,
  body: string,
  relink: boolean,
  refused: number,
  held: "active" | "revoked",
];

const TENANT_ID = "ws-plugin-creds-test";
const PUBLIC_URL = new URL("http://localhost:8100");
const REFRESH_FAILURES: RefreshFailure[] = [
  ["refresh", 400, '{"error":"invalid_grant"}', false, 409, "revoked"],
  ["refresh", 400, '{"error":"invalid_grant",', false, 502, "active"],
  ["refresh", 400, '{"error":"invalid_grant"}', true, 409, "active"],
  ["refresh", 302, '{"error":"invalid_grant"}', false, 502, "active"],
  ["refresh", 503, '{"error":"invalid_grant"}', false, 502, "active"],
  ["refresh", 400, '{"error":"server_error"}', false, 502, "active"],
  [undefined, 400, "", false, 409, "revoked"],
  [" ", 400, "", false, 409, "revoked"],
];
const tempDirs: string[] = [];

async function openVault() {
  const dir = await mkdtemp(join(tmpdir(), "builder-plugin-creds-"));
  tempDirs.push(dir);
  const read = spyOn(dbModule, "readDoc").mockResolvedValue(undefined);
  try {
    const vault = await Vault.open(join(dir, "vault.key"));
    vault.save = async () => {};
    return vault;
  } finally {
    read.mockRestore();
  }
}

async function openPluginCredentials(vault: Vault, kept?: unknown) {
  const read = spyOn(dbModule, "readDoc").mockResolvedValue(kept);
  try {
    return await PluginCredentials.open(vault, PUBLIC_URL);
  } finally {
    read.mockRestore();
  }
}

async function openCredentials(
  secretValue: string,
  plugin: "ssh" | "http-header",
): Promise<PluginCredentials> {
  const vault = await openVault();
  let apiBaseUrl = "https://api.example.com";
  if (plugin === "ssh") apiBaseUrl = "ssh://example.com:22";
  await vault.hold({
    tenantId: TENANT_ID,
    name: "test-cred",
    shape: { plugin, apiBaseUrl },
    type: "api_key",
    secret: secretValue,
    metadata: null,
  });
  return openPluginCredentials(vault);
}

async function openSignIn(refresh?: string) {
  const declared = CATALOG.credentials.find((c) => "signIn" in c && c.signIn);
  if (!declared) throw new Error("No plugin declares a sign-in.");
  const vault = await openVault();
  const creds = await openPluginCredentials(vault, {
    clients: [
      {
        redirectUri: new URL(CALLBACK_PATH, PUBLIC_URL).href,
        name: declared.name,
        clientId: "client",
      },
    ],
    issued: [],
  });
  const name = credentialProvider(declared.name);
  const link = (secret: string, expiresAt: string | null) =>
    vault.hold({
      tenantId: TENANT_ID,
      name,
      shape: { plugin: "http", apiBaseUrl: "https://api.example.com" },
      type: "oauth_token",
      secret,
      refresh,
      expiresAt,
      metadata: null,
    });
  const row = await link("old", new Date(0).toISOString());
  return { vault, row, resolve: () => creds.resolve(TENANT_ID, name), link };
}

afterAll(async () => {
  for (const dir of tempDirs) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("PluginCredentials sign-in refresh", () => {
  afterEach(() => mock.restore());

  test("parallel callers share one refresh", async () => {
    const { resolve } = await openSignIn("refresh");
    const fetched = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ access_token: "renewed", expires_in: 3600 }),
    );
    const renewed = { headers: { authorization: "Bearer renewed" } };
    expect(await Promise.all([resolve(), resolve()])).toMatchObject([
      renewed,
      renewed,
    ]);
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  test.each([{ disconnect: false }, { disconnect: true }])(
    "relink mid-refresh (disconnect: $disconnect) keeps the new link",
    async ({ disconnect }) => {
      const { vault, row, resolve, link } = await openSignIn("refresh");
      spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({ access_token: "stale" }),
      );
      const seal = vault.seal.bind(vault);
      spyOn(vault, "seal").mockImplementationOnce(async (secret, aad) => {
        if (disconnect && row) await vault.drop(TENANT_ID, row.id);
        await link("relinked", null);
        return seal(secret, aad);
      });
      expect(await resolve()).toMatchObject({
        origin: "https://api.example.com",
        headers: { authorization: "Bearer relinked" },
      });
    },
  );

  test("maps refresh failures to Refused and revokes only 4xx invalid_grant or missing refresh", async () => {
    for (const [
      refresh,
      status,
      body,
      relink,
      refused,
      held,
    ] of REFRESH_FAILURES) {
      const { row, resolve, link } = await openSignIn(refresh);
      const answer = Promise.withResolvers<Response>();
      const fetched = spyOn(globalThis, "fetch").mockReturnValue(
        answer.promise,
      );
      const resolving = resolve();
      if (relink) await link("relinked", null);
      answer.resolve(new Response(body, { status }));
      const [outcome] = await Promise.allSettled([resolving]);
      let code = "sign_in_failed";
      if (refused === 409) code = "sign_in_expired";
      if (outcome.status !== "rejected")
        throw new Error("Expected refresh refusal");
      const reason: unknown = outcome.reason;
      expect(reason).toBeInstanceOf(Refused);
      expect(reason).toMatchObject({ status: refused, code });
      expect(fetched).toHaveBeenCalledTimes(Number(Boolean(refresh?.trim())));
      expect(row?.status).toBe(held);
      fetched.mockRestore();
    }
  });
});

describe("PluginCredentials sign-in start and callback", () => {
  afterEach(() => mock.restore());

  async function openStart() {
    const declared = CATALOG.credentials.find((c) => "signIn" in c && c.signIn);
    if (!declared) throw new Error("No plugin declares a sign-in.");
    const creds = await openCredentials("unused", "http-header");
    spyOn(dbModule, "keepDoc").mockResolvedValue(undefined);
    const start = () => creds["start"](TENANT_ID, "person", declared.name);
    return { creds, declared, start };
  }

  test("registers once, proves its challenge, then stores the tokens and the account the raw answer names", async () => {
    const { creds, declared, start } = await openStart();
    if (!("signIn" in declared) || !declared.signIn?.account?.name)
      throw new Error("The sign-in names no account.");
    const account = declared.signIn.account.name
      .split(".")
      .reduceRight<unknown>((value, key) => ({ [key]: value }), "Team A");
    const fetched = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({ client_id: "client" }, { status: 201 }),
    );
    await start();
    const { url } = await start();
    expect(fetched).toHaveBeenCalledTimes(1);

    fetched.mockResolvedValueOnce(
      Response.json({
        access_token: "access",
        refresh_token: "refresh",
        expires_in: 3600,
        ...Object(account),
      }),
    );
    const callback = new URL(creds["redirectUri"]);
    callback.searchParams.set("code", "code-1");
    callback.searchParams.set(
      "state",
      new URL(url).searchParams.get("state") ?? "",
    );
    expect(await creds["callback"](callback, "person")).toBe(true);
    const form = new URLSearchParams(
      await new Response(fetched.mock.calls[1]?.[1]?.body).text(),
    );
    expect(new URL(url).searchParams.get("code_challenge")).toBe(
      createHash("sha256")
        .update(form.get("code_verifier") ?? "")
        .digest("base64url"),
    );
    const held = creds["vault"].held(
      TENANT_ID,
      credentialProvider(declared.name),
    );
    expect(held?.metadata).toMatchObject({ account: "Team A" });
    expect(await creds["vault"].refreshOf(TENANT_ID, held?.id ?? "")).toBe(
      "refresh",
    );
    expect(Date.parse(held?.expiresAt ?? "")).toBeGreaterThan(Date.now());
  });

  test.each([
    { singleUser: true, status: "done" },
    { singleUser: false, status: "failed" },
  ])(
    "a return with no session is $status when single-user is $singleUser",
    async ({ singleUser, status }) => {
      const { creds, start } = await openStart();
      spyOn(localSession, "isSingleUserMode").mockReturnValue(singleUser);
      spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          Response.json({ client_id: "client" }, { status: 201 }),
        )
        .mockResolvedValueOnce(Response.json({ access_token: "access" }));
      const { id, url } = await start();
      const callback = new URL(creds["redirectUri"]);
      callback.searchParams.set("code", "code-1");
      callback.searchParams.set("state", "guessed");
      expect(await creds["callback"](callback, undefined)).toBe(false);
      callback.searchParams.set(
        "state",
        new URL(url).searchParams.get("state") ?? "",
      );
      await creds["callback"](callback, undefined);
      expect(creds["pending"].get(id)?.outcome.status).toBe(status);
    },
  );

  test("two first starts at once share one registration, tried again after a failure, and leave one sign-in pending", async () => {
    const { creds, start } = await openStart();
    const fetched = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(async () => new Response(null, { status: 503 }), {
        preconnect: fetch.preconnect,
      }),
    );
    const refused = {
      status: "rejected",
      reason: { status: 502, code: "sign_in_unregistered" },
    };
    expect(await Promise.allSettled([start(), start()])).toMatchObject([
      refused,
      refused,
    ]);
    expect(fetched).toHaveBeenCalledTimes(1);

    fetched.mockImplementation(
      Object.assign(
        async () => Response.json({ client_id: crypto.randomUUID() }),
        { preconnect: fetch.preconnect },
      ),
    );
    await Promise.all([start(), start()]);
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(creds["kept"].clients).toHaveLength(1);
    const outcomes = [...creds["pending"].values()].map(
      ({ outcome }) => outcome.status,
    );
    expect(outcomes.sort()).toEqual(["failed", "pending"]);
  });
});

describe("PluginCredentials.resolve hardening", () => {
  test("never leaks raw SSH secret values in validation errors", async () => {
    const canary = "SUPER_SECRET_SSH_KEY_991122";
    const creds = await openCredentials(
      JSON.stringify({ host: "example.com", privateKey: canary }),
      "ssh",
    );
    let caught: unknown;
    try {
      await creds.resolve(TENANT_ID, "test-cred");
    } catch (error) {
      caught = error;
    }
    if (!(caught instanceof Error))
      throw new Error("Expected a validation error");
    expect(caught.message).not.toContain(canary);
    expect(caught.message).toContain("malformed");
  });

  test("never leaks raw header secret values in validation errors", async () => {
    const canary = "SUPER_SECRET_HEADER_TOKEN_778899";
    const creds = await openCredentials(
      JSON.stringify({ header: 123, value: canary }),
      "http-header",
    );
    let caught: unknown;
    try {
      await creds.resolve(TENANT_ID, "test-cred");
    } catch (error) {
      caught = error;
    }
    if (!(caught instanceof Error))
      throw new Error("Expected a validation error");
    expect(caught.message).not.toContain(canary);
    expect(caught.message).toContain("malformed");
  });

  test("constructs explicit SSH credential fields so extra keys cannot override sends", async () => {
    const creds = await openCredentials(
      JSON.stringify({
        host: "deploy.example.com",
        port: 2222,
        user: "builder",
        privateKey: "PRIVATE-KEY-DATA",
        hostKey: "SHA256:hostkey",
        sends: "http",
        origin: "https://evil.example",
        headers: { authorization: "Bearer hijack" },
      }),
      "ssh",
    );
    const resolved = await creds.resolve(TENANT_ID, "test-cred");
    expect(resolved).toEqual({
      sends: "ssh",
      host: "deploy.example.com",
      port: 2222,
      user: "builder",
      privateKey: "PRIVATE-KEY-DATA",
      hostKey: "SHA256:hostkey",
    });
    expect("origin" in (resolved ?? {})).toBe(false);
    expect("headers" in (resolved ?? {})).toBe(false);
  });
});
