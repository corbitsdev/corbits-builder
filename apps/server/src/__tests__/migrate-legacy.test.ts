import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Vault } from "../credentials/vault.ts";
import { db, migrate } from "../db/db.ts";
import { LEGACY_CREDENTIAL_MIGRATION_DOC, migrateLegacyCredentials } from "../db/migrate-legacy-credentials.ts";
import { migrateLegacyProjects } from "../db/migrate-legacy-projects.ts";
import { Store, type State } from "../db/store.ts";
import { Project, projectRoot } from "../projects/project.ts";
import { Projects } from "../projects/projects.ts";
import type { Settings } from "../settings/settings.ts";
import type { Forwarder } from "../credentials/forward.ts";

async function expectReject(promise: Promise<unknown>, expectedSubstring: string): Promise<void> {
  let caught: unknown;
  try { await promise; } catch (cause) { caught = cause; }
  expect(caught instanceof Error ? caught.message : String(caught)).toContain(expectedSubstring);
}

const TEST_WORKSPACE_ID = "ws-mig-legacy-1";
const TEST_PROJECT_TENANT_1 = "tenant-proj-mig-1";
const TEST_PROJECT_TENANT_2 = "tenant-proj-mig-2";
const TEST_PROJECT_ID_1 = "proj-mig-active-1";
const TEST_PROJECT_ID_2 = "proj-mig-archived-2";
const TEST_CRED_ID_1 = "cred-mig-openai-1";
const TEST_CRED_ID_2 = "cred-mig-oauth-2";
const TEST_CRED_ID_BAD = "cred-mig-wrongkey-3";
const TEST_PROVIDER_ID = "prov-mig-openai-1";
const TEST_CATALOG_ID = "cat-mig-openai-1";

const TEST_KEY_HEX = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const OTHER_KEY_HEX = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
const CREATED_AT = "2026-02-01T10:00:00.000Z";
const UPDATED_AT = "2026-02-02T12:30:00.000Z";
const SHIPPED_AT = "2026-02-03T15:45:00.000Z";

const tempDirs: string[] = [];

function makeMemoryStore(): { store: Store; saveCount: () => number } {
  let saves = 0;
  const state: State = {
    workspaces: [{ id: TEST_WORKSPACE_ID, name: "Legacy Workspace", ownerId: "user-mig-1", createdAt: CREATED_AT }],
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
  instance.save = async () => {
    saves += 1;
  };
  instance.saveState = async (mutate) => {
    mutate(state);
    saves += 1;
  };
  return { store: instance as unknown as Store, saveCount: () => saves };
}

async function makeTempVault(): Promise<{ vault: Vault; saveCount: () => number }> {
  const keyBytes = crypto.getRandomValues(new Uint8Array(32));
  const cryptoKey = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt", "decrypt"]);
  let saves = 0;
  const instance = Object.create(Vault.prototype) as {
    key: CryptoKey;
    data: Vault["data"];
    save: () => Promise<void>;
  };
  instance.key = cryptoKey;
  instance.data = { providers: [], credentials: [], catalog: [], userSecrets: [] };
  instance.save = async () => {
    saves += 1;
  };
  return { vault: instance as unknown as Vault, saveCount: () => saves };
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(32));
  for (let i = 0; i < 32; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function encryptLegacyAead(
  keyHex: string,
  plaintext: string,
  credentialId: string,
  column: "secret" | "refreshSecret",
): Promise<string> {
  const keyBytes = hexToBytes(keyHex);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", keyBytes));
  const keyId = Array.from(digest.subarray(0, 4), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const cryptoKey = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = new TextEncoder().encode(JSON.stringify(["credential-secret", credentialId, column]));
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, cryptoKey, new TextEncoder().encode(plaintext)),
  );
  const blob = new Uint8Array(iv.length + sealed.length);
  blob.set(iv, 0);
  blob.set(sealed, iv.length);
  return `enc:aead:${keyId}:${Buffer.from(blob).toString("base64")}`;
}

const createdLegacyRelations = new Set<string>();

async function assertSafeForLegacyFixture(): Promise<void> {
  const dbRows: unknown = await db`select current_database() as name`;
  const dbName =
    Array.isArray(dbRows) && typeof dbRows[0] === "object" && dbRows[0] !== null && "name" in dbRows[0]
      ? String((dbRows[0] as { name: unknown }).name)
      : "";
  if (dbName.toLowerCase().includes("test")) return;
  const checks = [
    "artifacts.artifact",
    "public.model_provider",
    "public.credential",
    "public.provider",
    "public.project",
    "public.tenant",
  ];
  for (const relation of checks) {
    if (createdLegacyRelations.has(relation)) continue;
    const rows: unknown = await db`select to_regclass(${relation}) as reg`;
    const exists =
      Array.isArray(rows) &&
      typeof rows[0] === "object" &&
      rows[0] !== null &&
      "reg" in rows[0] &&
      (rows[0] as { reg: unknown }).reg !== null;
    if (exists) {
      throw new Error(
        `Refusing to drop pre-existing legacy relation "${relation}" on non-test database "${dbName}". Point DATABASE_URL at a database whose name contains "test".`,
      );
    }
  }
}

async function dropLegacyTestTables(): Promise<void> {
  await assertSafeForLegacyFixture();
  await db`delete from docs where key = ${LEGACY_CREDENTIAL_MIGRATION_DOC}`;
  if (createdLegacyRelations.has("artifacts.artifact")) await db`drop schema if exists artifacts cascade`;
  if (createdLegacyRelations.has("public.model_provider")) await db`drop table if exists public.model_provider cascade`;
  if (createdLegacyRelations.has("public.credential")) await db`drop table if exists public.credential cascade`;
  if (createdLegacyRelations.has("public.provider")) await db`drop table if exists public.provider cascade`;
  if (createdLegacyRelations.has("public.project")) await db`drop table if exists public.project cascade`;
  if (createdLegacyRelations.has("public.tenant")) await db`drop table if exists public.tenant cascade`;
  createdLegacyRelations.clear();
}

async function deleteArtifactBlobs(projectId: string): Promise<void> {
  const rows: unknown = await db`select change from records where project_id = ${projectId}`;
  if (!Array.isArray(rows)) return;
  for (const row of rows) {
    if (typeof row !== "object" || row === null || !("change" in row)) continue;
    const change = row.change as { type?: string; artifactId?: string; version?: { version?: number } };
    if (change.type !== "artifact.filed" || !change.artifactId || !change.version?.version) continue;
    await db`delete from blobs where key = ${`artifact:${change.artifactId}:${String(change.version.version)}`}`;
  }
}

async function cleanProjectRecords(): Promise<void> {
  for (const projectId of [TEST_PROJECT_ID_1, TEST_PROJECT_ID_2]) {
    await deleteArtifactBlobs(projectId);
    await db`delete from records where project_id = ${projectId}`;
    await db`delete from events where project_id = ${projectId}`;
  }
}

async function seedLegacyProjectFixture(): Promise<{ legacyDataDir: string; targetDataDir: string }> {
  await assertSafeForLegacyFixture();
  await db`create table public.tenant (id text primary key, name text not null, slug text not null, domain text not null, parent_id text, created_at timestamptz not null default now())`;
  createdLegacyRelations.add("public.tenant");
  await db`create table public.project (id text primary key, tenant_id text not null references public.tenant(id), title text not null, status text not null default 'active', version_of_project_id text, shipped_at timestamptz, following text[] not null default '{}', values jsonb not null default '{}'::jsonb, plan jsonb, created_at timestamptz not null default now(), updated_at timestamptz not null default now())`;
  createdLegacyRelations.add("public.project");
  await db`create schema artifacts`;
  await db`create table artifacts.artifact (id text primary key, tenant_id text not null, kind text not null, title text not null, content text not null, archived_at timestamptz, created_at timestamptz not null default now())`;
  createdLegacyRelations.add("artifacts.artifact");
  await db`
    insert into public.tenant (id, name, slug, domain, parent_id) values
      (${TEST_WORKSPACE_ID}, 'Main Workspace', 'main-ws', 'main.local', null),
      (${TEST_PROJECT_TENANT_1}, 'Active Project', 'proj-1', 'p1.local', ${TEST_WORKSPACE_ID}),
      (${TEST_PROJECT_TENANT_2}, 'Archived Project', 'proj-2', 'p2.local', ${TEST_WORKSPACE_ID})
  `;
  await db`
    insert into public.project (id, tenant_id, title, status, version_of_project_id, shipped_at, following, values, created_at, updated_at) values
      (${TEST_PROJECT_ID_1}, ${TEST_PROJECT_TENANT_1}, 'Legacy Storefront', 'active', null, ${SHIPPED_AT}, array['build'], ${JSON.stringify({ domain: "shop.example" })}::jsonb, ${CREATED_AT}, ${UPDATED_AT}),
      (${TEST_PROJECT_ID_2}, ${TEST_PROJECT_TENANT_2}, 'Legacy Storefront v2', 'archived', ${TEST_PROJECT_ID_1}, null, '{}', '{}'::jsonb, ${CREATED_AT}, ${UPDATED_AT})
  `;
  const appBundleV1 = JSON.stringify({ files: { "index.html": "<h1>Old V1 App</h1>" } });
  const appBundleV2 = JSON.stringify({ files: { "index.html": "<h1>Legacy App</h1>" } });
  await db`
    insert into artifacts.artifact (id, tenant_id, kind, title, content, archived_at, created_at) values
      ('art-prd-1', ${TEST_PROJECT_TENANT_1}, 'product_requirements', 'Product Requirements', '# Legacy PRD', null, '2026-02-01T10:00:00.000Z'),
      ('art-app-1', ${TEST_PROJECT_TENANT_1}, 'app', 'App', ${appBundleV1}, null, '2026-02-01T11:00:00.000Z'),
      ('art-app-2', ${TEST_PROJECT_TENANT_1}, 'app', 'App', ${appBundleV2}, null, '2026-02-02T11:00:00.000Z'),
      ('art-archived-1', ${TEST_PROJECT_TENANT_1}, 'notes', 'Old Note', 'Should not import', now(), '2026-02-01T12:00:00.000Z')
  `;
  const legacyDataDir = await mkdtemp(join(tmpdir(), "builder-mig-legacy-dir-"));
  const targetDataDir = await mkdtemp(join(tmpdir(), "builder-mig-target-dir-"));
  tempDirs.push(legacyDataDir, targetDataDir);
  const legacyAppDir = join(legacyDataDir, "projects", TEST_PROJECT_ID_1, "app");
  await mkdir(join(legacyAppDir, "src"), { recursive: true });
  await writeFile(join(legacyAppDir, "src", "main.ts"), "export const migrated = true;\n");
  await symlink("/etc/hosts", join(legacyAppDir, "escape-link"));
  return { legacyDataDir, targetDataDir };
}

async function seedLegacyCredentialFixture(secrets: { apiKey: string; access: string; refresh: string }): Promise<void> {
  await assertSafeForLegacyFixture();
  await db`create table public.provider (id text primary key, tenant_id text not null, name text not null, plugin text not null, api_base_url text, created_at timestamptz not null default now(), updated_at timestamptz not null default now())`;
  createdLegacyRelations.add("public.provider");
  await db`create table public.credential (id text primary key, tenant_id text not null, provider_id text not null references public.provider(id), name text not null, type text not null, description text, secret text not null, refresh_secret text, expires_at timestamptz, status text not null default 'active', metadata jsonb, created_at timestamptz not null default now(), updated_at timestamptz not null default now())`;
  createdLegacyRelations.add("public.credential");
  await db`create table public.model_provider (id text primary key, tenant_id text not null, name text not null, plugin text not null, base_url text not null, credential_id text, disabled boolean not null default false, created_at timestamptz not null default now(), updated_at timestamptz not null default now())`;
  createdLegacyRelations.add("public.model_provider");
  const encryptedApiKey = await encryptLegacyAead(TEST_KEY_HEX, secrets.apiKey, TEST_CRED_ID_1, "secret");
  const encryptedAccess = await encryptLegacyAead(TEST_KEY_HEX, secrets.access, TEST_CRED_ID_2, "secret");
  const encryptedRefresh = await encryptLegacyAead(TEST_KEY_HEX, secrets.refresh, TEST_CRED_ID_2, "refreshSecret");
  const wrongKeySecret = await encryptLegacyAead(OTHER_KEY_HEX, "should-never-decrypt", TEST_CRED_ID_BAD, "secret");
  await db`
    insert into public.provider (id, tenant_id, name, plugin, api_base_url) values
      (${TEST_PROVIDER_ID}, ${TEST_WORKSPACE_ID}, 'openai', 'openai', 'https://api.openai.com/v1')
  `;
  await db`
    insert into public.credential (id, tenant_id, provider_id, name, type, description, secret, refresh_secret, status, metadata) values
      (${TEST_CRED_ID_1}, ${TEST_WORKSPACE_ID}, ${TEST_PROVIDER_ID}, 'openai', 'api_key', 'OpenAI key', ${encryptedApiKey}, null, 'active', '{"tier":"pro"}'::jsonb),
      (${TEST_CRED_ID_2}, ${TEST_WORKSPACE_ID}, ${TEST_PROVIDER_ID}, 'codex', 'oauth', null, ${encryptedAccess}, ${encryptedRefresh}, 'active', null),
      (${TEST_CRED_ID_BAD}, ${TEST_WORKSPACE_ID}, ${TEST_PROVIDER_ID}, 'broken', 'api_key', null, ${wrongKeySecret}, null, 'active', null)
  `;
  await db`
    insert into public.model_provider (id, tenant_id, name, plugin, base_url, credential_id, disabled) values
      (${TEST_CATALOG_ID}, ${TEST_WORKSPACE_ID}, 'openai', 'openai', 'https://api.openai.com/v1', ${TEST_CRED_ID_1}, false)
  `;
}

afterAll(async () => {
  await cleanProjectRecords();
  await dropLegacyTestTables();
  for (const dir of tempDirs) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("legacy fresh install no-op", () => {
  test("does nothing when legacy tables do not exist", async () => {
    await migrate();
    await dropLegacyTestTables();
    const { store, saveCount } = makeMemoryStore();
    const { vault, saveCount: vaultSaves } = await makeTempVault();
    const dataDir = await mkdtemp(join(tmpdir(), "builder-mig-fresh-"));
    tempDirs.push(dataDir);
    const logs: string[] = [];

    const projectResult = await migrateLegacyProjects(store, dataDir);
    const credResult = await migrateLegacyCredentials(vault, {
      encryptionKeyHex: TEST_KEY_HEX,
      log: (line) => logs.push(line),
    });

    expect(projectResult).toEqual({ projectsMigrated: 0, artifactsImported: 0, filesImported: 0 });
    expect(credResult).toEqual({ providersMigrated: 0, credentialsMigrated: 0, catalogMigrated: 0, skipped: 0 });
    expect(saveCount()).toBe(0);
    expect(vaultSaves()).toBe(0);
    expect(logs).toEqual([]);
  });
});

describe("legacy project migration", () => {
  test("migrates public.project, artifacts.artifact, and app/ files idempotently", async () => {
    await migrate();
    await cleanProjectRecords();
    await dropLegacyTestTables();
    const { legacyDataDir, targetDataDir } = await seedLegacyProjectFixture();
    const { store } = makeMemoryStore();

    const first = await migrateLegacyProjects(store, targetDataDir, { legacyDataDirs: [legacyDataDir] });
    expect(first).toEqual({ projectsMigrated: 2, artifactsImported: 3, filesImported: 2 });

    const active = store.state.projects.find((project) => project.projectId === TEST_PROJECT_ID_1);
    expect(active).toEqual({
      projectId: TEST_PROJECT_ID_1,
      tenantId: TEST_WORKSPACE_ID,
      title: "Legacy Storefront",
      status: "active",
      shippedAt: SHIPPED_AT,
      profile: null,
      createdAt: CREATED_AT,
      updatedAt: UPDATED_AT,
    });
    const archived = store.state.projects.find((project) => project.projectId === TEST_PROJECT_ID_2);
    expect(archived?.status).toBe("archived");
    expect(archived?.versionOf).toEqual({ projectId: TEST_PROJECT_ID_1, title: "Legacy Storefront" });

    const opened = await Project.open(TEST_PROJECT_ID_1, projectRoot(targetDataDir, TEST_PROJECT_ID_1));
    expect(opened.data.values).toEqual({ domain: "shop.example" });
    expect(opened.data.following).toEqual(["build"]);
    expect(opened.data.artifacts.map((artifact) => artifact.kind)).toEqual(["product_requirements", "app"]);
    expect(opened.artifact("app")?.versions).toHaveLength(2);
    const prd = opened.artifact("product_requirements");
    expect(prd).toBeDefined();
    if (prd !== undefined) expect((await opened.content(prd))?.content).toBe("# Legacy PRD");

    expect(await readFile(join(targetDataDir, "projects", TEST_PROJECT_ID_1, "app", "index.html"), "utf8")).toBe("<h1>Legacy App</h1>");
    expect(await readFile(join(targetDataDir, "projects", TEST_PROJECT_ID_1, "app", "src", "main.ts"), "utf8")).toBe("export const migrated = true;\n");
    expect(await Bun.file(join(targetDataDir, "projects", TEST_PROJECT_ID_1, "app", "escape-link")).exists()).toBe(false);

    const second = await migrateLegacyProjects(store, targetDataDir, { legacyDataDirs: [legacyDataDir] });
    expect(second).toEqual({ projectsMigrated: 0, artifactsImported: 0, filesImported: 0 });
    expect(await db`select count(*)::int as c from public.project`).toEqual([{ c: 2 }]);

    // Verify a migrated project with profile: null resolves the workspace's default profile cleanly.
    let resolvedProfile: string | undefined;
    const settingsStub = {
      profileFor: () => "default-profile",
      modelFor: async (_tenantId: string, profile: string) => {
        resolvedProfile = profile;
        return undefined;
      },
      pluginAccess: () => ({}),
      pluginSettings: () => ({}),
    } as unknown as Settings;
    const projects = new Projects(store, settingsStub, targetDataDir, {} as Forwarder);
    if (active !== undefined) {
      await expectReject(
        (projects as unknown as { open: (record: typeof active) => Promise<unknown> }).open(active),
        "Connect an AI provider",
      );
      expect(resolvedProfile).toBe("default-profile");
    }
  });
});

describe("legacy credential migration", () => {
  test("decrypts with CREDENTIAL_ENCRYPTION_KEY and re-seals into Vault idempotently without logging secrets", async () => {
    await migrate();
    await dropLegacyTestTables();
    const secrets = {
      apiKey: "sk-legacy-super-secret-value-12345",
      access: "oauth-access-token-xyz-999",
      refresh: "oauth-refresh-token-abc-777",
    };
    await seedLegacyCredentialFixture(secrets);
    const { vault, saveCount } = await makeTempVault();
    const logs: string[] = [];

    const badKeyResult = await migrateLegacyCredentials(vault, {
      encryptionKeyHex: "not-a-valid-hex-key",
      log: (line) => logs.push(line),
    });
    expect(badKeyResult).toEqual({ providersMigrated: 0, credentialsMigrated: 0, catalogMigrated: 0, skipped: 0 });
    expect(logs.join("\n")).not.toContain("not-a-valid-hex-key");

    logs.length = 0;
    const first = await migrateLegacyCredentials(vault, {
      encryptionKeyHex: TEST_KEY_HEX,
      log: (line) => logs.push(line),
    });
    expect(first).toEqual({ providersMigrated: 1, credentialsMigrated: 2, catalogMigrated: 1, skipped: 1 });
    expect(saveCount()).toBe(1);

    expect(await vault.secretOf(TEST_WORKSPACE_ID, TEST_CRED_ID_1)).toBe(secrets.apiKey);
    expect(await vault.secretOf(TEST_WORKSPACE_ID, TEST_CRED_ID_2)).toBe(secrets.access);
    expect(await vault.refreshOf(TEST_WORKSPACE_ID, TEST_CRED_ID_2)).toBe(secrets.refresh);
    expect(vault.data.credentials.find((cred) => cred.id === TEST_CRED_ID_2)?.type).toBe("oauth_token");
    expect(vault.data.providers).toHaveLength(1);
    expect(vault.data.catalog).toHaveLength(1);

    const combinedLogs = logs.join("\n");
    for (const sensitive of [secrets.apiKey, secrets.access, secrets.refresh, TEST_KEY_HEX, "should-never-decrypt"]) {
      expect(combinedLogs).not.toContain(sensitive);
    }

    const second = await migrateLegacyCredentials(vault, {
      encryptionKeyHex: TEST_KEY_HEX,
      log: (line) => logs.push(line),
    });
    expect(second).toEqual({ providersMigrated: 0, credentialsMigrated: 0, catalogMigrated: 0, skipped: 1 });
    expect(saveCount()).toBe(1);
    expect(await db`select count(*)::int as c from public.credential`).toEqual([{ c: 3 }]);

    // Deleting a migrated credential must NEVER resurrect it on restart.
    vault.data.credentials = vault.data.credentials.filter((cred) => cred.id !== TEST_CRED_ID_1);
    const afterDelete = await migrateLegacyCredentials(vault, {
      encryptionKeyHex: TEST_KEY_HEX,
      log: (line) => logs.push(line),
    });
    expect(afterDelete).toEqual({ providersMigrated: 0, credentialsMigrated: 0, catalogMigrated: 0, skipped: 1 });
    expect(vault.data.credentials.some((cred) => cred.id === TEST_CRED_ID_1)).toBe(false);

    // Unset CREDENTIAL_ENCRYPTION_KEY warns clearly when public.credential has rows.
    const warnLogs: string[] = [];
    const unsetResult = await migrateLegacyCredentials(vault, {
      encryptionKeyHex: "",
      log: (line) => warnLogs.push(line),
    });
    expect(unsetResult).toEqual({ providersMigrated: 0, credentialsMigrated: 0, catalogMigrated: 0, skipped: 0 });
    expect(warnLogs.some((line) => line.includes("CREDENTIAL_ENCRYPTION_KEY is unset"))).toBe(true);
  });
});
