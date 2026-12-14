import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { unzip, zip, ZipError } from "@corbits/zip";
import type { ServerAuth } from "../auth/better-auth.ts";
import { Router } from "../auth/router.ts";
import { Vault, type CredentialRow, type UserSecretRow } from "../credentials/vault.ts";
import { appendEvent, db, migrate } from "../db/db.ts";
import { env } from "../db/environment.ts";
import { Store, type ProjectRecord, type State } from "../db/store.ts";
import { CATALOG } from "../plugins/catalog.ts";
import type { Project as CoordinatorProject } from "../plugins/discover.ts";
import { executePause } from "../plugins/execute.ts";
import { Project, projectRoot } from "../projects/project.ts";
import { safeMkdirInside, safeReadInside, safeWriteInside } from "../projects/shared.ts";
import type { Settings } from "../settings/settings.ts";

env.BUILDER_SINGLE_USER = true;

const { consumeLocalBootToken, createLocalSessionCookie, localBootTokenValue, SINGLE_USER } =
  await import("../auth/better-auth.ts");
const { isLoopbackHost, mountAuth } = await import("../auth/auth.ts");
const { isBlockedHost, SECRET_APPROVE_LABEL, secretProxy } = await import("../credentials/user-secrets.ts");
const { mountVault } = await import("../credentials/vault-routes.ts");
const { mountTransfer } = await import("../projects/transfer.ts");

const TENANT_ID = "ws-sec-test";

beforeAll(async () => {
  await migrate();
});

function makeMemoryStore(projects: ProjectRecord[] = []): Store {
  const state: State = {
    workspaces: [{ id: TENANT_ID, name: "Security Test", ownerId: SINGLE_USER.id, createdAt: new Date().toISOString() }],
    members: [],
    invitations: [],
    projects,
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

function makeMemoryVault(credentials: CredentialRow[] = [], userSecrets: UserSecretRow[] = []): Vault {
  const instance = Object.create(Vault.prototype) as {
    data: Vault["data"];
    save: () => Promise<void>;
    secretOf: () => Promise<string | undefined>;
  };
  instance.data = { providers: [], credentials, catalog: [], userSecrets };
  instance.save = async () => {};
  instance.secretOf = async () => "dummy-secret-value";
  return instance as unknown as Vault;
}

const fakeServerAuth = (): ServerAuth => ({ api: {} }) as unknown as ServerAuth;
const fakeSettings = (): Settings => ({ profileFor: () => undefined }) as unknown as Settings;

async function expectRejects(promise: Promise<unknown>, check: (cause: unknown) => void): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (cause) {
    caught = cause;
  }
  expect(caught).toBeDefined();
  check(caught);
}

function patchZipPath(archive: Uint8Array<ArrayBuffer>, from: string, to: string): Uint8Array<ArrayBuffer> {
  const src = new TextEncoder().encode(from);
  const dst = new TextEncoder().encode(to);
  if (src.length !== dst.length) throw new Error("Replacement path must match byte length.");
  const copy = new Uint8Array(archive);
  let matches = 0;
  for (let i = 0; i <= copy.length - src.length; i++) {
    let equal = true;
    for (let j = 0; j < src.length; j++) {
      if (copy[i + j] !== src[j]) {
        equal = false;
        break;
      }
    }
    if (equal) {
      copy.set(dst, i);
      matches++;
    }
  }
  if (matches < 2) throw new Error("Expected local header and central directory matches.");
  return copy;
}

function makeConsentProject(termsValue: unknown): CoordinatorProject {
  return {
    state: async () => ({ facts: new Set(["app_exists"]), personFacts: new Set(), asksApprovals: false }),
    values: async (names) =>
      Object.fromEntries(names.map((name) => [name, name === "cloudflare.terms" ? termsValue : undefined])),
    following: async () => [],
    start: async () => ({ runs: [], notStarted: [] }),
    plan: async () => ({ steps: [] }),
    hasCredential: async () => false,
    workStanding: async () => ({ admitted: true }),
    appStarters: new Map(),
    working: async () => [],
    heldBack: () => "",
    deploy: async () => ({ runId: "run-stub" }),
    startConcepts: async () => [],
  };
}

async function approveSecrets(projectId: string, secrets: readonly UserSecretRow[]): Promise<void> {
  let seq = 1;
  for (const secret of secrets) {
    const questionId = `q-${secret.id}`;
    await appendEvent(projectId, seq++, {
      type: "question",
      question: { id: questionId, resume: { call: { command: "secrets.request", secretId: secret.id, name: secret.name } } },
    });
    await appendEvent(projectId, seq++, {
      type: "answer",
      id: questionId,
      answer: { answers: { approve: [SECRET_APPROVE_LABEL] } },
    });
  }
}

describe("1a. Boot token and loopback host validation", () => {
  test("consumeLocalBootToken succeeds once and rejects replay", () => {
    const repoRoot = resolve(import.meta.dir, "..", "..", "..", "..");
    const script = [
      'import { consumeLocalBootToken, localBootTokenValue } from "./apps/server/src/auth/better-auth.ts";',
      "const token = localBootTokenValue();",
      "const first = typeof token === 'string' && consumeLocalBootToken(token);",
      "const replay = typeof token === 'string' && consumeLocalBootToken(token);",
      "const malformed = consumeLocalBootToken('not-hex');",
      "process.stdout.write(JSON.stringify({ hasToken: typeof token === 'string', first, replay, malformed }));",
    ].join(" ");
    const result = Bun.spawnSync([process.execPath, "--conditions=intx-src", "-e", script], {
      cwd: repoRoot,
      env: { BUILDER_SINGLE_USER: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(new TextDecoder().decode(result.stdout)) as {
      hasToken: boolean;
      first: boolean;
      replay: boolean;
      malformed: boolean;
    };
    expect(parsed).toEqual({ hasToken: true, first: true, replay: false, malformed: false });
  });

  test("isLoopbackHost accepts loopback hosts and rejects evil.example", () => {
    expect(isLoopbackHost(new Request("http://localhost:8100/api/auth/get-session"))).toBe(true);
    expect(isLoopbackHost(new Request("http://127.0.0.1:8100/api/auth/get-session"))).toBe(true);
    expect(isLoopbackHost(new Request("http://[::1]:8100/api/auth/get-session"))).toBe(true);
    expect(isLoopbackHost(new Request("http://localhost:8100/", { headers: { host: "evil.example" } }))).toBe(false);
    expect(isLoopbackHost(new Request("http://localhost:8100/", { headers: { host: "localhost.evil.example:8100" } }))).toBe(false);
  });
});

describe("1b. Single-user mountAuth lockdown", () => {
  test("blocks same-origin without token, blocks sign-up, accepts valid local_token once, and clears cookie on sign-out", async () => {
    const store = makeMemoryStore();
    const router = new Router(store);
    mountAuth(router, store, fakeServerAuth());

    const sameOriginRes = await router.fetch(
      new Request("http://localhost:8100/api/auth/get-session", {
        headers: { host: "localhost:8100", "sec-fetch-site": "same-origin" },
      }),
    );
    expect(sameOriginRes.status).toBe(403);

    const evilHostRes = await router.fetch(
      new Request("http://localhost:8100/api/auth/get-session", { headers: { host: "evil.example" } }),
    );
    expect(evilHostRes.status).toBe(403);

    const signUpRes = await router.fetch(
      new Request("http://localhost:8100/api/auth/sign-up/email", {
        method: "POST",
        headers: { host: "localhost:8100", "content-type": "application/json" },
        body: JSON.stringify({ email: "a@evil.example", password: "password123", name: "Attacker" }),
      }),
    );
    expect(signUpRes.status).toBe(403);

    const token = localBootTokenValue();
    expect(typeof token).toBe("string");
    const bootRes = await router.fetch(
      new Request(`http://localhost:8100/api/auth/get-session?local_token=${String(token)}`, {
        headers: { host: "localhost:8100" },
      }),
    );
    expect(bootRes.status).toBe(200);
    const cookie = bootRes.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("builder_local_session=");
    expect(consumeLocalBootToken(String(token))).toBe(false);

    const replayRes = await router.fetch(
      new Request(`http://localhost:8100/api/auth/get-session?local_token=${String(token)}`, {
        headers: { host: "localhost:8100" },
      }),
    );
    expect(replayRes.status).toBe(403);

    const signOutRes = await router.fetch(
      new Request("http://localhost:8100/api/auth/sign-out", {
        method: "POST",
        headers: { host: "localhost:8100", cookie: cookie.split(";")[0] ?? "" },
      }),
    );
    expect(signOutRes.status).toBe(200);
    const cleared = signOutRes.headers.get("set-cookie") ?? "";
    expect(cleared).toContain("builder_local_session=;");
    expect(cleared).toContain("Max-Age=0");
  });
});

describe("2. Host symlink defense", () => {
  test("safeReadInside, safeWriteInside, and safeMkdirInside refuse symlinks escaping workspace", async () => {
    const base = await mkdtemp(join(tmpdir(), "builder-symlink-sec-"));
    try {
      const workspace = join(base, "workspace");
      const outside = join(base, "outside");
      await safeMkdirInside(workspace, ".");
      await safeMkdirInside(outside, ".");
      const outsideFile = join(outside, "secret.txt");
      await writeFile(outsideFile, "TOP_SECRET");
      await symlink(outsideFile, join(workspace, "escape-file"));
      await symlink(outside, join(workspace, "escape-dir"));

      expect(await safeReadInside(workspace, "escape-file")).toBeUndefined();
      expect(await safeReadInside(workspace, "escape-dir/secret.txt")).toBeUndefined();

      const isSymlinkErr = (cause: unknown) => {
        expect(cause).toBeInstanceOf(Error);
        expect((cause as Error).message).toMatch(/symbolic link/i);
      };
      await expectRejects(safeWriteInside(workspace, "escape-file", "OVERWRITTEN"), isSymlinkErr);
      await expectRejects(safeWriteInside(workspace, "escape-dir/pwn.txt", "OVERWRITTEN"), isSymlinkErr);
      await expectRejects(safeMkdirInside(workspace, "escape-dir/nested"), isSymlinkErr);
      expect(await readFile(outsideFile, "utf8")).toBe("TOP_SECRET");

      await safeMkdirInside(workspace, "safe/dir");
      await safeWriteInside(workspace, "safe/dir/ok.txt", "hello");
      const content = await safeReadInside(workspace, "safe/dir/ok.txt");
      expect(content ? new TextDecoder().decode(content) : undefined).toBe("hello");
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});

describe("3a. User-secret SSRF protection", () => {
  test("rejects loopback, RFC1918, metadata hosts, and http:// URLs", async () => {
    const blockedHosts = ["127.0.0.1", "localhost", "[::1]", "10.0.0.1", "192.168.1.1", "169.254.169.254"];
    for (const host of [...blockedHosts, "::1"]) expect(isBlockedHost(host)).toBe(true);
    expect(isBlockedHost("api.example.com")).toBe(false);

    const projectId = `sec-ssrf-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const userSecrets: UserSecretRow[] = [
      { id: "sec-http", tenantId: TENANT_ID, name: "http-secret", description: "", allowedHost: "api.example.com", headerName: "Authorization", credentialId: "cred-http", createdAt: now },
      ...blockedHosts.map((host, idx) => ({
        id: `sec-blocked-${String(idx)}`,
        tenantId: TENANT_ID,
        name: `blocked-${String(idx)}`,
        description: "",
        allowedHost: host,
        headerName: "Authorization",
        credentialId: `cred-blocked-${String(idx)}`,
        createdAt: now,
      })),
    ];
    const vault = makeMemoryVault([], userSecrets);
    try {
      await approveSecrets(projectId, userSecrets);
      const httpRes = await secretProxy(TENANT_ID, projectId, "http-secret", vault)("http://api.example.com/v1");
      expect(httpRes.status).toBe(403);
      for (const [idx, host] of blockedHosts.entries()) {
        const res = await secretProxy(TENANT_ID, projectId, `blocked-${String(idx)}`, vault)(`https://${host}/secret`);
        expect(res.status).toBe(403);
      }
    } finally {
      await db`delete from events where project_id = ${projectId}`;
    }
  });
});

describe("3b. User-secret provider isolation", () => {
  test("isUserSecretCredential blocks attaching a user secret to a model provider", async () => {
    const now = new Date().toISOString();
    const userCred: CredentialRow = {
      id: "cred-user-secret-1",
      tenantId: TENANT_ID,
      providerId: "user-secret",
      name: "STRIPE_KEY",
      type: "user_secret",
      description: null,
      status: "active",
      expiresAt: null,
      metadata: null,
      sealed: "",
      sealedRefresh: null,
      createdAt: now,
      updatedAt: now,
    };
    const vault = makeMemoryVault([userCred], []);
    expect(vault.isUserSecretCredential(TENANT_ID, userCred.id)).toBe(true);
    expect(vault.isUserSecretCredential(TENANT_ID, "cred-regular-provider")).toBe(false);

    const store = makeMemoryStore();
    const router = new Router(store);
    mountAuth(router, store, fakeServerAuth());
    mountVault(router, vault, store);

    const cookie = createLocalSessionCookie(new Request("http://localhost:8100/")).split(";")[0] ?? "";
    const res = await router.fetch(
      new Request(`http://localhost:8100/api/tenants/${TENANT_ID}/catalog/providers`, {
        method: "POST",
        headers: { host: "localhost:8100", cookie, "content-type": "application/json" },
        body: JSON.stringify({ name: "Provider", plugin: "openai", baseURL: "https://api.openai.com/v1", credentialId: userCred.id }),
      }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("invalid_credential");
  });
});

describe("4. ZIP export section filtering and ZIP bomb bounds", () => {
  test("transfer export with sections=planning excludes app code in JSON and ZIP", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-export-sec-"));
    const projectId = `sec-export-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const record: ProjectRecord = {
      projectId,
      tenantId: TENANT_ID,
      title: "Export Security Test",
      status: "active",
      shippedAt: null,
      profile: null,
      createdAt: now,
      updatedAt: now,
    };
    const artifactIds: string[] = [];
    try {
      const project = await Project.open(projectId, projectRoot(dataDirectory, projectId));
      const prd = await project.file({ kind: "product_requirements", title: "PRD", content: "# Public planning spec" });
      const app = await project.file({ kind: "app", title: "App", content: JSON.stringify({ files: { "src/app.ts": "APP_CODE_ONLY" } }) });
      artifactIds.push(prd.artifactId, app.artifactId);

      const store = makeMemoryStore([record]);
      const router = new Router(store);
      mountTransfer(router, store, fakeSettings(), dataDirectory);

      const jsonRes = await router.fetch(new Request(`http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/export?sections=planning`));
      expect(jsonRes.status).toBe(200);
      const exported = (await jsonRes.json()) as { documents: { kind: string }[] };
      expect(exported.documents.map((doc) => doc.kind)).toEqual(["product_requirements"]);
      expect(JSON.stringify(exported)).not.toContain("APP_CODE_ONLY");

      const zipRes = await router.fetch(new Request(`http://localhost:8100/api/tenants/${TENANT_ID}/projects/${projectId}/export/archive?sections=planning`));
      expect(zipRes.status).toBe(200);
      const paths = (await unzip(new Uint8Array(await zipRes.arrayBuffer()))).map((entry) => entry.path);
      expect(paths).toContain("project.json");
      expect(paths).toContain("planning/product_requirements.md");
      expect(paths.some((path) => path.startsWith("build/"))).toBe(false);
    } finally {
      await db`delete from records where project_id = ${projectId}`;
      await db`delete from events where project_id = ${projectId}`;
      for (const id of artifactIds) await db`delete from blobs where key like ${`artifact:${id}:%`}`;
      await rm(dataDirectory, { recursive: true, force: true });
    }
  });

  test("packages/zip rejects path traversal and oversized archives", async () => {
    const isZipError = (cause: unknown) => {
      expect(cause).toBeInstanceOf(ZipError);
    };
    await expectRejects(zip([{ path: "../escape.txt", data: "evil" }]), isZipError);
    const traversal = patchZipPath(await zip([{ path: "aa/bb.txt", data: "payload" }]), "aa/bb.txt", "../bb.txt");
    await expectRejects(unzip(traversal), isZipError);
    const bomb = await zip([{ path: "bomb.txt", data: "A".repeat(200_000) }]);
    expect(bomb.byteLength).toBeLessThan(2048);
    await expectRejects(unzip(bomb, { maxTotalBytes: 1024 }), isZipError);
  });
});

describe("5. Cloudflare consent expiry", () => {
  test("fresh ISO timestamp passes while >1-hour expired timestamp fails", async () => {
    const freshIso = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const expiredIso = new Date(Date.now() - 61 * 60 * 1000).toISOString();
    expect(await executePause(CATALOG, makeConsentProject(freshIso), { plugin: "cloudflare", action: "publish" })).toBeUndefined();
    expect(await executePause(CATALOG, makeConsentProject(expiredIso), { plugin: "cloudflare", action: "publish" })).toEqual({
      plugin: "cloudflare",
      action: "account",
      input: {},
      resume: "rerun",
    });
  });
});
