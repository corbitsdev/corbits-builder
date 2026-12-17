import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createModelInference,
  createRoutedShellTool,
  defineBuilderDirector,
  type Model,
  type Tool,
} from "@corbits-builder/ai";
import { defineAgent } from "@corbits-experimental/core";
import { createCryptoWebcrypto } from "@corbits-experimental/core-adapter-crypto-webcrypto";
import {
  callTool,
  createInferenceScripted,
  say,
} from "@corbits-experimental/core-adapter-inference-scripted";
import {
  envelopeHash,
  type BytesReader,
  type PortContext,
} from "@corbits-experimental/core-protocol";
import type { Role } from "../db/store.ts";

const suiteTempDir = mkdtempSync(join(tmpdir(), "builder-core-unit-suite-"));
process.env.BUILDER_DB_PATH = join(suiteTempDir, "builder.db");
process.env.BUILDER_DATA = suiteTempDir;
// Clean up on process exit rather than afterAll so sibling test files sharing db.ts keep their handle valid.
process.once("exit", () => {
  rmSync(suiteTempDir, { recursive: true, force: true });
});

const { createServerAuth } = await import("../auth/better-auth.ts");
const { Vault } = await import("../credentials/vault.ts");
const {
  getBlobs,
  keepDoc,
  migrate,
  migrateDatabase,
  openSqliteDatabase,
  readBlob,
  readDoc,
  writeBlob,
  writeBlobIfMissing,
  writeDoc,
} = await import("../db/db.ts");
const { Store } = await import("../db/store.ts");
const { createWorkspaceAccess } = await import("./access.ts");
const { openCore } = await import("./runtime.ts");
const { createVaultSecrets } = await import("./secrets.ts");

const tempDirs: string[] = [];
const GEMINI: Model = {
  provider: "google-genai",
  baseURL: "https://generativelanguage.googleapis.com",
  model: "gemini-4-carbon",
  key: "test-key",
};

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "builder-core-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const stubBytes: BytesReader = {
  open: async () => {
    throw new Error("unused in unit test");
  },
};

function makeContext(overrides: Partial<PortContext> = {}): PortContext {
  return {
    runId: "run-test-1",
    intentId: "intent-1",
    directorRef: "test-agent",
    bytes: stubBytes,
    ...overrides,
  };
}

function readPragmas(sqlite: ReturnType<typeof openSqliteDatabase>) {
  const journalMode = sqlite
    .query<{ journal_mode: string }, []>("PRAGMA journal_mode;")
    .get()?.journal_mode;
  const busyTimeout = sqlite
    .query<{ timeout: number }, []>("PRAGMA busy_timeout;")
    .get()?.timeout;
  const synchronous = sqlite
    .query<{ synchronous: number }, []>("PRAGMA synchronous;")
    .get()?.synchronous;
  const foreignKeys = sqlite
    .query<{ foreign_keys: number }, []>("PRAGMA foreign_keys;")
    .get()?.foreign_keys;
  return { journalMode, busyTimeout, synchronous, foreignKeys };
}

describe("SQLite builder.db and core.db setup", () => {
  test("opens builder.db and core.db in WAL mode with mandatory PRAGMAs", async () => {
    const dir = makeTempDir();
    const builderPath = join(dir, "builder.db");
    const corePath = join(dir, "core.db");

    const builderDb = openSqliteDatabase(builderPath);
    try {
      migrateDatabase(builderDb);
      expect(readPragmas(builderDb)).toEqual({
        journalMode: "wal",
        busyTimeout: 5000,
        synchronous: 1,
        foreignKeys: 1,
      });

      const tables = builderDb
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table'",
        )
        .all()
        .map((row) => row.name);
      for (const expected of [
        "docs",
        "doc_versions",
        "blobs",
        "folder_versions",
        "user",
        "session",
        "account",
        "verification",
      ]) {
        expect(tables).toContain(expected);
      }
    } finally {
      builderDb.close();
    }

    const core = openCore({ dbPath: corePath });
    try {
      expect(await core.listRunsByProject("proj-empty")).toEqual([]);
    } finally {
      await core.close();
    }
    const coreCheck = openSqliteDatabase(corePath);
    try {
      expect(readPragmas(coreCheck)).toEqual({
        journalMode: "wal",
        busyTimeout: 5000,
        synchronous: 1,
        foreignKeys: 1,
      });
    } finally {
      coreCheck.close();
    }
  });

  test("builder.db helpers round-trip docs, doc_versions, and blobs", async () => {
    await migrate();
    const suffix = crypto.randomUUID();

    await writeDoc(`doc-${suffix}`, { hello: "sqlite" });
    expect(await readDoc<{ hello: string }>(`doc-${suffix}`)).toEqual({
      hello: "sqlite",
    });

    await keepDoc(`kept-${suffix}`, { v: 1 });
    await keepDoc(`kept-${suffix}`, { v: 2 });
    expect(await readDoc<{ v: number }>(`kept-${suffix}`)).toEqual({ v: 2 });

    const payload = new Uint8Array([1, 2, 3, 4]);
    await writeBlob(`blob-${suffix}`, payload);
    await writeBlobIfMissing(`blob-${suffix}`, new Uint8Array([9, 9]));
    expect(await readBlob(`blob-${suffix}`)).toEqual(payload);
    const map = await getBlobs([`blob-${suffix}`, "missing-blob"]);
    expect(map.size).toBe(1);
    expect(map.get(`blob-${suffix}`)).toEqual(payload);
  });

  test("Better Auth runs sign-up and session lookup on SQLite", async () => {
    await migrate();
    const store = await Store.open();
    const auth = createServerAuth(store, {
      baseURL: "http://localhost:8100",
      secret: "0123456789abcdef0123456789abcdef",
      trustedOrigins: ["http://localhost:8100"],
    });
    const email = `sqlite-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const signUp = await auth.handler(
      new Request("http://localhost:8100/api/auth/sign-up/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:8100",
        },
        body: JSON.stringify({
          email,
          password: "password-123456",
          name: "SQLite User",
        }),
      }),
    );
    expect(signUp.status).toBe(200);
    const body = (await signUp.json()) as { user?: { email?: string } };
    expect(body.user?.email).toBe(email);
  });

  test("Better Auth respects BUILDER_COLLABORATORS=false and email allowlists on sign-up", async () => {
    await migrate();
    const { env } = await import("../db/environment.ts");
    const store = await Store.open();
    const previousCollaborators = env.BUILDER_COLLABORATORS;
    try {
      env.BUILDER_COLLABORATORS = false;
      const disabledAuth = createServerAuth(store, {
        baseURL: "http://localhost:8100",
        secret: "0123456789abcdef0123456789abcdef",
        trustedOrigins: ["http://localhost:8100"],
      });
      const blockedSignUp = await disabledAuth.handler(
        new Request("http://localhost:8100/api/auth/sign-up/email", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:8100",
          },
          body: JSON.stringify({
            email: `blocked-${crypto.randomUUID().slice(0, 8)}@example.com`,
            password: "password-123456",
            name: "Blocked User",
          }),
        }),
      );
      expect(blockedSignUp.status).toBe(400);

      env.BUILDER_COLLABORATORS = true;
      const allowedEmail = `allowed-${crypto.randomUUID().slice(0, 8)}@example.com`;
      const allowlistAuth = createServerAuth(store, {
        baseURL: "http://localhost:8100",
        secret: "0123456789abcdef0123456789abcdef",
        trustedOrigins: ["http://localhost:8100"],
        allowedEmails: [allowedEmail],
      });
      const deniedRes = await allowlistAuth.handler(
        new Request("http://localhost:8100/api/auth/sign-up/email", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:8100",
          },
          body: JSON.stringify({
            email: `other-${crypto.randomUUID().slice(0, 8)}@example.com`,
            password: "password-123456",
            name: "Other User",
          }),
        }),
      );
      expect(deniedRes.status).not.toBe(429);
      expect(deniedRes.ok).toBe(false);
    } finally {
      if (previousCollaborators === undefined) delete env.BUILDER_COLLABORATORS;
      else env.BUILDER_COLLABORATORS = previousCollaborators;
    }
  });
});

describe("Core Vault Secrets port", () => {
  test("resolves and seals secrets with WebCrypto AAD binding and detects stale versions", async () => {
    await migrate();
    const dir = makeTempDir();
    const vault = await Vault.open(join(dir, "vault.key"));
    const tenantId = `ws-${crypto.randomUUID().slice(0, 8)}`;
    const secretValue = "sk-live-super-secret-value";

    const row = await vault.addCredential({
      tenantId,
      providerId: "openai",
      name: "openai-key",
      type: "api_key",
      secret: secretValue,
    });

    const webCrypto = createCryptoWebcrypto();
    const secrets = createVaultSecrets({
      vault,
      crypto: webCrypto,
      allow: (agent) => agent !== "blocked-agent",
    });

    const context = makeContext({ labels: { tenantId } });
    const signal = new AbortController().signal;

    const resolved = await secrets.resolve(
      { handle: "openai-key", agent: "builder" },
      context,
      signal,
    );
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) throw new Error("expected resolve to succeed");
    expect(resolved.output.credentialId).toBe(row.id);
    expect(resolved.output.version).toBe(row.updatedAt);

    const denied = await secrets.resolve(
      { handle: "openai-key", agent: "blocked-agent" },
      context,
      signal,
    );
    expect(denied.ok).toBe(false);
    if (denied.ok) throw new Error("expected resolve to be denied");
    expect(denied.error.code).toBe("denied");

    const missing = await secrets.resolve(
      { handle: "nonexistent", agent: "builder" },
      context,
      signal,
    );
    expect(missing.ok).toBe(false);
    if (missing.ok) throw new Error("expected resolve to be not-found");
    expect(missing.error.code).toBe("not-found");

    const recipient = await webCrypto.generateSealingKeyPair(signal);
    const sealed = await secrets.seal(
      {
        credentialId: resolved.output.credentialId,
        version: resolved.output.version,
        recipientPublicKey: recipient.publicKey,
        agent: "builder",
      },
      context,
      signal,
    );
    expect(sealed.ok).toBe(true);
    if (!sealed.ok) throw new Error("expected seal to succeed");

    expect(sealed.output.envelopeHash).toBe(
      await envelopeHash(sealed.output.envelope),
    );
    const opened = await webCrypto.open(
      {
        privateKey: recipient.privateKey,
        envelope: sealed.output.envelope,
        aad: recipient.publicKey,
      },
      signal,
    );
    expect(new TextDecoder().decode(opened)).toBe(secretValue);

    let wrongAadRejected = false;
    try {
      await webCrypto.open(
        {
          privateKey: recipient.privateKey,
          envelope: sealed.output.envelope,
          aad: "wrong-aad",
        },
        signal,
      );
    } catch {
      wrongAadRejected = true;
    }
    expect(wrongAadRejected).toBe(true);

    await Bun.sleep(5);
    await vault.replaceSecret(tenantId, row.id, "sk-live-rotated");
    const stale = await secrets.seal(
      {
        credentialId: resolved.output.credentialId,
        version: resolved.output.version,
        recipientPublicKey: recipient.publicKey,
        agent: "builder",
      },
      context,
      signal,
    );
    expect(stale.ok).toBe(false);
    if (stale.ok) throw new Error("expected seal to reject stale version");
    expect(stale.error.code).toBe("stale-version");
  });
});

describe("Core Workspace Access port", () => {
  test("returns allow, deny, and ask based on workspace roles and plugin approval rules", async () => {
    const memberships = new Map<string, readonly Role[]>([
      ["ws-1:u-owner", ["owner"]],
      ["ws-1:u-member", ["member"]],
    ]);

    const access = createWorkspaceAccess({
      rolesFor: (tenantId, principalId) =>
        memberships.get(`${tenantId}:${principalId}`) ?? [],
      rules: [
        {
          id: "plugin-deploy-ask",
          action: "deploy",
          resource: "prod:*",
          decision: "ask",
          reason: "Production deploys require explicit approval.",
        },
        {
          id: "plugin-delete-deny",
          action: "delete",
          resource: "system:*",
          decision: "deny",
          reason: "System resources cannot be deleted.",
        },
      ],
    });

    const signal = new AbortController().signal;

    const ownerWrite = await access.decide(
      { agent: "builder", action: "write", resource: "project:1" },
      makeContext({ principal: "u-owner", labels: { tenantId: "ws-1" } }),
      signal,
    );
    expect(ownerWrite).toEqual({
      ok: true,
      output: { decision: "allow", matched: [{ grantId: "role:owner" }] },
    });

    const memberRead = await access.decide(
      { agent: "builder", action: "read", resource: "project:1" },
      makeContext({ principal: "u-member", labels: { tenantId: "ws-1" } }),
      signal,
    );
    expect(memberRead).toEqual({
      ok: true,
      output: { decision: "allow", matched: [{ grantId: "role:member:read" }] },
    });

    const memberWrite = await access.decide(
      { agent: "builder", action: "write", resource: "project:1" },
      makeContext({ principal: "u-member", labels: { tenantId: "ws-1" } }),
      signal,
    );
    expect(memberWrite.ok).toBe(true);
    if (!memberWrite.ok) throw new Error("expected memberWrite decide ok");
    expect(memberWrite.output.decision).toBe("deny");

    const memberShell = await access.decide(
      { agent: "builder", action: "tool:shell", resource: "project:1" },
      makeContext({ principal: "u-member", labels: { tenantId: "ws-1" } }),
      signal,
    );
    expect(memberShell.ok).toBe(true);
    if (!memberShell.ok) throw new Error("expected memberShell decide ok");
    expect(memberShell.output.decision).toBe("deny");

    const ownerShell = await access.decide(
      { agent: "builder", action: "tool:shell", resource: "project:1" },
      makeContext({ principal: "u-owner", labels: { tenantId: "ws-1" } }),
      signal,
    );
    expect(ownerShell).toEqual({
      ok: true,
      output: { decision: "allow", matched: [{ grantId: "role:owner" }] },
    });

    const outsider = await access.decide(
      { agent: "builder", action: "read", resource: "project:1" },
      makeContext({ principal: "u-outsider", labels: { tenantId: "ws-1" } }),
      signal,
    );
    expect(outsider.ok).toBe(true);
    if (!outsider.ok) throw new Error("expected outsider decide ok");
    expect(outsider.output.decision).toBe("deny");

    const askDeploy = await access.decide(
      { agent: "deployer", action: "deploy", resource: "prod:site" },
      makeContext({ principal: "u-owner", labels: { tenantId: "ws-1" } }),
      signal,
    );
    expect(askDeploy).toEqual({
      ok: true,
      output: {
        decision: "ask",
        matched: [{ grantId: "plugin-deploy-ask" }],
        reason: "Production deploys require explicit approval.",
        request: { action: "deploy", resource: "prod:site", agent: "deployer" },
      },
    });

    const denyDelete = await access.decide(
      { agent: "deployer", action: "delete", resource: "system:config" },
      makeContext({ principal: "u-owner", labels: { tenantId: "ws-1" } }),
      signal,
    );
    expect(denyDelete).toEqual({
      ok: true,
      output: {
        decision: "deny",
        matched: [{ grantId: "plugin-delete-deny" }],
        reason: "System resources cannot be deleted.",
      },
    });
  });
});

describe("Core LocalRuntime SQLite restart persistence", () => {
  test("persists conversation and >16 KiB spilled blobs across runtime restarts on core.db", async () => {
    const dir = makeTempDir();
    const corePath = join(dir, "core.db");
    const largeReply = `LARGE-${"x".repeat(20_000)}`;

    const agent = defineAgent({
      id: "persisted-agent",
      systemPrompt: "You reply concisely.",
      conversation: "open",
    });

    const first = openCore({
      dbPath: corePath,
      directors: [agent],
      inference: createInferenceScripted({ script: [say(largeReply)] }),
    });

    let runId: string;
    try {
      const report = await first.runtime.run(agent, {
        trigger: { type: "message", payload: "hello before restart" },
      });
      runId = report.runId;
      expect(report.status).toBe("running");
    } finally {
      await first.close();
    }

    const second = openCore({
      dbPath: corePath,
      directors: [agent],
      inference: createInferenceScripted({
        script: [say("second turn after restart")],
      }),
    });

    try {
      await second.runtime.send(runId, "hello after restart");
      const resumed = await second.runtime.run(runId);
      expect(resumed.status).toBe("running");

      const state = await second.runtime.state(runId);
      const texts = state.conversation.flatMap((entry) =>
        entry.turn.content
          .filter((block) => block.type === "text")
          .map((block) => block.text),
      );
      expect(texts).toContain("hello before restart");
      expect(texts).toContain(largeReply);
      expect(texts).toContain("hello after restart");
      expect(texts).toContain("second turn after restart");
    } finally {
      await second.close();
    }
  });

  test("routes specialists through one shared director, unregisters cleanly to 0, and deletes pre-restart specialist runs", async () => {
    const dir = makeTempDir();
    const corePath = join(dir, "core.db");
    const commands: string[] = [];

    const first = openCore({
      dbPath: corePath,
      inference: createInferenceScripted({
        script: [
          callTool("shell", { command: "echo specialist-ok" }),
          say("specialist done"),
          say("second specialist done"),
        ],
      }),
    });

    let persistedRunId: string;
    try {
      expect(first.childDirectorCount).toBe(0);

      const shellTool: Tool = {
        name: "shell",
        description: "Test shell tool",
        inputSchema: {
          type: "object",
          properties: { command: { type: "string" } },
          required: ["command"],
        },
        async handler(args) {
          commands.push(
            typeof args["command"] === "string" ? args["command"] : "",
          );
          return "exit code 0\nspecialist-ok";
        },
      };

      const innerDirector = defineAgent({
        id: "specialist",
        systemPrompt: "You are a specialist.",
        conversation: "open",
        tools: [shellTool],
      });

      // Run 1: executes via shared childDirector, unregisters to 0, and deletes in-process.
      const key1 = "proj-1/agent-1";
      first.registerChild(key1, { director: innerDirector, shellTool });
      expect(first.childDirectorCount).toBe(1);

      let runId1: string;
      try {
        const report = await first.runtime.run(first.childDirector, {
          trigger: { type: "message", payload: "run shell" },
          labels: { projectId: "proj-1", childKey: key1 },
        });
        runId1 = report.runId;
        expect(report.status).toBe("running");
        expect(report.reply).toBe("specialist done");
      } finally {
        first.unregisterChild(key1);
      }
      expect(first.childDirectorCount).toBe(0);
      expect(commands).toEqual(["echo specialist-ok"]);

      await first.deleteRun(runId1);
      expect(await first.listRunsByProject("proj-1")).toEqual([]);

      // Run 2: left persisted across restart to prove deleteRun cleans up pre-restart specialist runs.
      const key2 = "proj-2/agent-2";
      first.registerChild(key2, { director: innerDirector, shellTool });
      try {
        const report = await first.runtime.run(first.childDirector, {
          trigger: { type: "message", payload: "persist me" },
          labels: { projectId: "proj-2", childKey: key2 },
        });
        persistedRunId = report.runId;
        expect(report.status).toBe("running");
      } finally {
        first.unregisterChild(key2);
      }
      expect(first.childDirectorCount).toBe(0);
    } finally {
      // Concurrent close() calls share one in-flight teardown promise.
      const c1 = first.close();
      const c2 = first.close();
      expect(c1).toBe(c2);
      await Promise.all([c1, c2]);
    }

    const second = openCore({ dbPath: corePath });
    try {
      expect(second.childDirectorCount).toBe(0);
      expect(await second.listRunsByProject("proj-2")).toEqual([
        persistedRunId,
      ]);
      await second.deleteRun(persistedRunId);
      expect(await second.listRunsByProject("proj-2")).toEqual([]);
    } finally {
      await second.close();
    }
  });
});

test("the coordinator records a blocked Gemini prompt with no text or candidates", async () => {
  const core = openCore({ dbPath: join(makeTempDir(), "core.db") });
  try {
    const blocked = { promptFeedback: { blockReason: "SAFETY" } };
    core.registerProject("proj-refusal", {
      coordinatorDirector: defineBuilderDirector({
        id: "coordinator",
        systemPrompt: "You reply concisely.",
        model: GEMINI,
      }),
      shellTool: createRoutedShellTool(() => undefined),
      inference: createModelInference(GEMINI, {
        fetch: async () => new Response(`data: ${JSON.stringify(blocked)}\n\n`),
      }),
    });
    const runId = await core.ensureProjectRun("proj-refusal", {
      tenantId: "tenant-1",
      workspaceId: "workspace-1",
      principal: undefined,
    });
    await core.pushMessage(runId, "Reply to this prompt");
    await core.waitIdle(runId);

    const { log } = await core.readSnapshot(runId);
    expect(
      log.filter(
        (entry) => entry.type === "message" && entry.from === "builder",
      ),
    ).toEqual([
      expect.objectContaining({ text: "Google blocked the prompt: SAFETY" }),
    ]);
  } finally {
    await core.close();
  }
});
