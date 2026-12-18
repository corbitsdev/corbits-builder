import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as dbModule from "../db/db.ts";
import { PluginCredentials } from "./plugin-credentials.ts";
import { Vault } from "./vault.ts";

const TENANT_ID = "ws-plugin-creds-test";
const tempDirs: string[] = [];

afterAll(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function openCredentials(
  secretValue: string,
  plugin: "ssh" | "http-header",
): Promise<PluginCredentials> {
  const dir = await mkdtemp(join(tmpdir(), "builder-plugin-creds-"));
  tempDirs.push(dir);
  const readSpy = spyOn(dbModule, "readDoc").mockResolvedValue(undefined);
  try {
    const vault = await Vault.open(join(dir, "vault.key"));
    vault.save = async () => {};
    await vault.hold({
      tenantId: TENANT_ID,
      name: "test-cred",
      shape: {
        plugin,
        apiBaseUrl:
          plugin === "ssh" ? "ssh://example.com:22" : "https://api.example.com",
      },
      type: "api_key",
      secret: secretValue,
      metadata: null,
    });
    return await PluginCredentials.open(
      vault,
      new URL("http://localhost:8100"),
    );
  } finally {
    readSpy.mockRestore();
  }
}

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
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).not.toContain(canary);
    expect((caught as Error).message).toContain("malformed");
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
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).not.toContain(canary);
    expect((caught as Error).message).toContain("malformed");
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
