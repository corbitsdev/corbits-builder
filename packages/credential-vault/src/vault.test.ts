import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import {
  createEnvKeyCipher,
  createVault,
  CredentialNameTakenError,
  InvalidCredentialMaterialError,
  type Vault,
} from "./index.ts";
import { credential } from "./schema.ts";
import { openTestDatabase, type TestDatabase } from "./test-database.ts";

const PG_TEST_URL = process.env["PG_TEST_URL"];

const KEY = "01".repeat(32);
const HOST_KEY = `SHA256:${"A".repeat(43)}`;

describe("createEnvKeyCipher", () => {
  const cipher = createEnvKeyCipher(KEY);

  test("opens what it sealed, under the same associated datum only", async () => {
    const sealed = await cipher.encrypt("the secret", "row-1");
    expect(sealed).not.toContain("the secret");
    expect(await cipher.decrypt(sealed, "row-1")).toBe("the secret");
    expect(cipher.decrypt(sealed, "row-2")).rejects.toThrow();
  });

  test("refuses a value sealed under another key, a tampered one and plaintext", async () => {
    const sealed = await cipher.encrypt("the secret", "row-1");
    const other = createEnvKeyCipher("02".repeat(32));
    expect(other.decrypt(sealed, "row-1")).rejects.toThrow("another key");
    const tampered = `${sealed.slice(0, -4)}AAAA`;
    expect(cipher.decrypt(tampered, "row-1")).rejects.toThrow();
    expect(cipher.decrypt("the secret", "row-1")).rejects.toThrow(
      "not a sealed credential",
    );
  });

  test("refuses a key that is not 32 bytes of hex", () => {
    expect(() => createEnvKeyCipher("01".repeat(16))).toThrow("64 hex");
    expect(() => createEnvKeyCipher("zz".repeat(32))).toThrow("64 hex");
  });
});

describe.skipIf(PG_TEST_URL === undefined)("createVault on Postgres", () => {
  let database: TestDatabase;
  let vault: Vault;

  beforeAll(async () => {
    database = await openTestDatabase(PG_TEST_URL ?? "", "store");
    vault = createVault({ db: database.db, cipher: createEnvKeyCipher(KEY) });
  });
  afterAll(() => database.close());

  test("seals the material: the table holds no secret, and material opens it", async () => {
    const stored = await vault.put({
      tenantId: "tenant-seal",
      name: "plugin.github",
      material: {
        kind: "http",
        origin: "https://api.github.com/some/path",
        token: "ghp_SECRET",
      },
      metadata: { label: "GitHub" },
    });
    expect(stored).toMatchObject({
      tenantId: "tenant-seal",
      ownerUserId: null,
      name: "plugin.github",
      kind: "http",
      metadata: { label: "GitHub" },
      status: "active",
      expiresAt: null,
    });
    const [row] = await database.db
      .select()
      .from(credential)
      .where(eq(credential.id, stored.id));
    expect(JSON.stringify(row)).not.toContain("ghp_SECRET");
    expect(await vault.material(stored.id)).toEqual({
      kind: "http",
      origin: "https://api.github.com",
      token: "ghp_SECRET",
    });
  });

  test("a sealed value copied onto another row does not open", async () => {
    const first = await vault.put({
      tenantId: "tenant-copy",
      name: "first",
      material: { kind: "api-key", value: "key-one" },
    });
    const second = await vault.put({
      tenantId: "tenant-copy",
      name: "second",
      material: { kind: "api-key", value: "key-two" },
    });
    const [source] = await database.db
      .select({ sealed: credential.sealedMaterial })
      .from(credential)
      .where(eq(credential.id, first.id));
    await database.db
      .update(credential)
      .set({ sealedMaterial: source!.sealed })
      .where(eq(credential.id, second.id));
    expect(vault.material(second.id)).rejects.toThrow();
  });

  test("an OAuth credential's expiry is the token's and survives the round trip", async () => {
    const expiresAt = new Date("2027-01-01T00:00:00.000Z");
    const stored = await vault.put({
      tenantId: "tenant-oauth",
      ownerUserId: "person-1",
      name: "provider:codex",
      material: {
        kind: "oauth",
        accessToken: "access",
        refreshToken: "refresh",
        expiresAt,
      },
    });
    expect(stored.ownerUserId).toBe("person-1");
    expect(stored.expiresAt?.toISOString()).toBe(expiresAt.toISOString());
    expect(await vault.material(stored.id)).toEqual({
      kind: "oauth",
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt,
    });
  });

  test("a name is unique within its tenant", async () => {
    const input = {
      tenantId: "tenant-name",
      name: "plugin.cloudflare",
      material: { kind: "api-key", value: "one" },
    } as const;
    await vault.put(input);
    expect(vault.put(input)).rejects.toBeInstanceOf(CredentialNameTakenError);
    await vault.put({ ...input, tenantId: "tenant-other" });
  });

  test("material of the wrong shape is refused without quoting it", async () => {
    const attempts = [
      { kind: "http", origin: "ftp://example.com", token: "SECRET-1" },
      {
        kind: "http-header",
        origin: "https://example.com",
        header: "bad header SECRET-2",
        value: "v",
      },
      {
        kind: "ssh",
        address: "203.0.113.9",
        user: "root",
        privateKey: "SECRET-3",
        hostKey: HOST_KEY,
      },
      { kind: "api-key", value: "" },
    ];
    for (const material of attempts) {
      const error = await vault
        .put({
          tenantId: "tenant-shape",
          name: crypto.randomUUID(),
          // Deliberately malformed input, as an untyped request body would carry it.
          material: material as never,
        })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(InvalidCredentialMaterialError);
      expect(String(error)).not.toContain("SECRET");
    }
  });

  test("lists a tenant's credentials a page at a time, in the order they were made", async () => {
    const names = ["a", "b", "c", "d", "e"];
    for (const name of names)
      await vault.put({
        tenantId: "tenant-list",
        name,
        material: { kind: "api-key", value: name },
      });
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await vault.list("tenant-list", {
        limit: 2,
        ...(cursor === undefined ? {} : { cursor }),
      });
      seen.push(...page.data.map((each) => each.name));
      cursor = page.nextCursor ?? undefined;
      pages++;
    } while (cursor !== undefined);
    expect(seen).toEqual(names);
    expect(pages).toBe(3);
  });

  test("resolves a name nearest tenant first, passing over one that is not active", async () => {
    const chain = ["project-1", "workspace-1", "install"];
    const put = (tenantId: string, value: string) =>
      vault.put({
        tenantId,
        name: "plugin.digitalocean",
        material: { kind: "api-key", value },
      });
    const installed = await put("install", "install-key");
    expect((await vault.resolve(chain, "plugin.digitalocean"))?.id).toBe(
      installed.id,
    );
    const workspace = await put("workspace-1", "workspace-key");
    expect((await vault.resolve(chain, "plugin.digitalocean"))?.id).toBe(
      workspace.id,
    );
    const project = await put("project-1", "project-key");
    expect((await vault.resolve(chain, "plugin.digitalocean"))?.id).toBe(
      project.id,
    );
    await database.db
      .update(credential)
      .set({ status: "revoked" })
      .where(eq(credential.id, project.id));
    expect((await vault.resolve(chain, "plugin.digitalocean"))?.id).toBe(
      workspace.id,
    );
    expect(await vault.resolve(["elsewhere"], "plugin.digitalocean")).toBe(
      undefined,
    );
  });

  test("replaces material in place, reactivating an expired credential", async () => {
    const stored = await vault.put({
      tenantId: "tenant-replace",
      name: "server",
      material: { kind: "api-key", value: "old" },
    });
    await database.db
      .update(credential)
      .set({ status: "expired" })
      .where(eq(credential.id, stored.id));
    await vault.replaceMaterial(stored.id, { kind: "api-key", value: "new" });
    expect(await vault.material(stored.id)).toEqual({
      kind: "api-key",
      value: "new",
    });
    expect((await vault.get(stored.id))?.status).toBe("active");
  });

  test("removes a credential", async () => {
    const stored = await vault.put({
      tenantId: "tenant-remove",
      name: "gone",
      material: { kind: "api-key", value: "x" },
    });
    await vault.remove(stored.id);
    expect(await vault.get(stored.id)).toBe(undefined);
    expect(vault.material(stored.id)).rejects.toThrow();
  });
});
