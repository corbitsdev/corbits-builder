import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isBlockedHost } from "@corbits-builder/isolation/private-ip";
import { mountAuth } from "../auth/auth.ts";
import {
  createLocalSessionCookie,
  SINGLE_USER,
} from "../auth/local-session.ts";
import { Router } from "../auth/router.ts";
import { openCore, type Core } from "../core/runtime.ts";
import * as dbModule from "../db/db.ts";
import { migrate } from "../db/db.ts";
import { env } from "../db/environment.ts";
import { Store } from "../db/store.ts";
import { Project } from "../projects/project.ts";
import { SECRET_APPROVE_LABEL, secretProxy } from "./user-secrets.ts";
import { mountVault } from "./vault-routes.ts";
import { Vault, type CredentialRow, type UserSecretRow } from "./vault.ts";

const TENANT_ID = "ws-user-secrets-test";
const originalSingleUser = env.BUILDER_SINGLE_USER;
const tempDirs: string[] = [];

beforeAll(async () => {
  env.BUILDER_SINGLE_USER = true;
  await migrate();
});

afterAll(async () => {
  env.BUILDER_SINGLE_USER = originalSingleUser;
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function makeIsolatedStore(): Promise<Store> {
  const readSpy = spyOn(dbModule, "readDoc").mockResolvedValue(undefined);
  try {
    const store = await Store.open();
    store.state.workspaces.push({
      id: TENANT_ID,
      name: "Security Test",
      ownerId: SINGLE_USER.id,
      createdAt: new Date().toISOString(),
    });
    store.save = async () => {};
    store.saveState = async (mutate) => {
      mutate(store.state);
    };
    return store;
  } finally {
    readSpy.mockRestore();
  }
}

async function makeIsolatedVault(
  credentials: CredentialRow[] = [],
  userSecrets: UserSecretRow[] = [],
): Promise<Vault> {
  const dir = await mkdtemp(join(tmpdir(), "builder-user-secrets-"));
  tempDirs.push(dir);
  const readSpy = spyOn(dbModule, "readDoc").mockResolvedValue(undefined);
  try {
    const vault = await Vault.open(join(dir, "vault.key"));
    vault.save = async () => {};
    vault.data.credentials.push(...credentials);
    vault.data.userSecrets.push(...userSecrets);
    vault.secretOf = async () => "dummy-secret-value";
    return vault;
  } finally {
    readSpy.mockRestore();
  }
}

async function approveSecrets(
  projectId: string,
  secrets: readonly UserSecretRow[],
  core: Core,
): Promise<void> {
  const project = await Project.open(
    projectId,
    join(tmpdir(), projectId),
    core,
    {
      tenantId: TENANT_ID,
      workspaceId: TENANT_ID,
      principal: SINGLE_USER.id,
    },
  );
  for (const secret of secrets) {
    const asked = await project.ask({
      asked: {
        questions: [
          {
            id: "approve",
            header: "Secret",
            question: `Approve ${secret.name}?`,
            options: [{ label: SECRET_APPROVE_LABEL, description: "Allow" }],
            multiple: false,
            custom: false,
          },
        ],
      },
      resume: {
        mode: "result",
        call: {
          command: "secrets.request",
          secretId: secret.id,
          name: secret.name,
        },
      },
    });
    await project.answer(asked.id, {
      answers: { approve: [SECRET_APPROVE_LABEL] },
    });
  }
}

describe("user-secret SSRF protection", () => {
  test("rejects loopback, RFC1918, metadata hosts, and http:// URLs", async () => {
    const blockedHosts = [
      "127.0.0.1",
      "localhost",
      "[::1]",
      "10.0.0.1",
      "192.168.1.1",
      "169.254.169.254",
    ];
    for (const host of [...blockedHosts, "::1"])
      expect(isBlockedHost(host)).toBe(true);
    expect(isBlockedHost("api.example.com")).toBe(false);

    const projectId = `sec-ssrf-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const userSecrets: UserSecretRow[] = [
      {
        id: "sec-http",
        tenantId: TENANT_ID,
        name: "http-secret",
        description: "",
        allowedHost: "api.example.com",
        headerName: "Authorization",
        credentialId: "cred-http",
        createdAt: now,
      },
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
    const vault = await makeIsolatedVault([], userSecrets);
    const core = openCore({ dbPath: ":memory:" });
    try {
      await approveSecrets(projectId, userSecrets, core);
      const httpRes = await secretProxy(
        TENANT_ID,
        projectId,
        "http-secret",
        vault,
        core,
      )("http://api.example.com/v1");
      expect(httpRes.status).toBe(403);
      for (const [idx, host] of blockedHosts.entries()) {
        const res = await secretProxy(
          TENANT_ID,
          projectId,
          `blocked-${String(idx)}`,
          vault,
          core,
        )(`https://${host}/secret`);
        expect(res.status).toBe(403);
      }
    } finally {
      await core.close();
    }
  });
});

describe("user-secret provider isolation", () => {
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
    const vault = await makeIsolatedVault([userCred], []);
    expect(vault.isUserSecretCredential(TENANT_ID, userCred.id)).toBe(true);
    expect(
      vault.isUserSecretCredential(TENANT_ID, "cred-regular-provider"),
    ).toBe(false);

    const store = await makeIsolatedStore();
    const router = new Router(store);
    mountAuth(router, store);
    mountVault(router, vault, store);

    const cookie =
      createLocalSessionCookie(new Request("http://localhost:8100/")).split(
        ";",
      )[0] ?? "";
    const res = await router.fetch(
      new Request(
        `http://localhost:8100/api/tenants/${TENANT_ID}/catalog/providers`,
        {
          method: "POST",
          headers: {
            host: "localhost:8100",
            cookie,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            name: "Provider",
            plugin: "openai",
            baseURL: "https://api.openai.com/v1",
            credentialId: userCred.id,
          }),
        },
      ),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("invalid_credential");
  });
});
