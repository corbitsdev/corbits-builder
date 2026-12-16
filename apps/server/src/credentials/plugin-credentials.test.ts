import {
  afterAll,
  afterEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { credentialProvider } from "@corbits-builder/plugin";
import * as dbModule from "../db/db.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { CALLBACK_PATH } from "./plugin-credentials-routes.ts";
import { PluginCredentials, Refused } from "./plugin-credentials.ts";
import { Vault } from "./vault.ts";

type RefreshFailure = [
  refresh: string | undefined,
  status: number,
  error: string,
  relink: boolean,
  refused: number,
  held: "active" | "revoked",
];

const TENANT_ID = "ws-plugin-creds-test";
const PUBLIC_URL = new URL("http://localhost:8100");
const REFRESH_FAILURES: RefreshFailure[] = [
  ["refresh", 400, "invalid_grant", false, 409, "revoked"],
  ["refresh", 400, "invalid_grant", true, 409, "active"],
  ["refresh", 503, "invalid_grant", false, 502, "active"],
  ["refresh", 400, "temporarily_unavailable", false, 502, "active"],
  [undefined, 400, "invalid_grant", false, 409, "revoked"],
  [" ", 400, "invalid_grant", false, 409, "revoked"],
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
      error,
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
      answer.resolve(Response.json({ error }, { status }));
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
