import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  callTool,
  createBuilderAgent,
  createInferenceScripted,
  defineBuilderDirector,
  say,
  type Model,
  type ToolDefinition,
} from "../../packages/ai/src/index.ts";
import {
  createSandboxIsolation,
  type Tool as SandboxTool,
} from "../../packages/isolation/src/index.ts";

const suiteTempDir = mkdtempSync(join(tmpdir(), "builder-core-e2e-suite-"));
process.env.BUILDER_DB_PATH = join(suiteTempDir, "builder.db");
process.env.BUILDER_DATA = suiteTempDir;

const { createWorkspaceAccess } =
  await import("../../apps/server/src/core/access.ts");
const { deleteCoreRun, openCoreRuntime } =
  await import("../../apps/server/src/core/runtime.ts");
const { createVaultSecrets } =
  await import("../../apps/server/src/core/secrets.ts");
const { Vault } = await import("../../apps/server/src/credentials/vault.ts");
const { migrate, openSqliteDatabase } =
  await import("../../apps/server/src/db/db.ts");

const tempDirs: string[] = [];

function makeTempDir(prefix = "builder-core-e2e-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

afterAll(() => {
  rmSync(suiteTempDir, { recursive: true, force: true });
});

const TEST_MODEL: Model = {
  provider: "openai",
  model: "scripted-model",
  baseURL: "http://127.0.0.1:0/v1",
  key: "test-key",
  contextWindow: 128_000,
  maxTokens: 4096,
};

function makeLocalToolsPort(
  defs: readonly {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
    handler: (args: Record<string, unknown>) => string;
  }[],
) {
  const byName = new Map(defs.map((d) => [d.name, d]));
  const definitions: ToolDefinition[] = defs.map(
    ({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema,
    }),
  );
  return {
    definitions,
    port: {
      async list() {
        return { ok: true as const, output: { tools: definitions } };
      },
      async run(request: {
        call: { id: string; name: string; arguments: Record<string, unknown> };
      }) {
        const def = byName.get(request.call.name);
        if (!def) {
          return {
            ok: false as const,
            error: {
              code: "not-found",
              message: `Unknown tool ${request.call.name}`,
              retryable: false,
            },
          };
        }
        const text = def.handler(request.call.arguments);
        return {
          ok: true as const,
          output: {
            result: {
              callId: request.call.id,
              content: [{ type: "text" as const, text }],
            },
          },
        };
      },
    },
  };
}

describe("Corbits Core 0.47.0 SQLite durability E2E", () => {
  test("1. Deterministic replay + mid-run restart recovery with >16 KiB spilled blobs on core.db", async () => {
    const dir = makeTempDir();
    const corePath = join(dir, "core.db");
    const largePayload = `SPILLED-BLOB-${"A".repeat(24_000)}`;

    const director = defineBuilderDirector({
      id: "e2e/replay-restart",
      systemPrompt: "You reply concisely.",
      model: TEST_MODEL,
    });

    const first = openCoreRuntime({
      dbPath: corePath,
      directors: [director],
      inference: createInferenceScripted({ script: [say(largePayload)] }),
    });

    let runId: string;
    let firstEventCount = 0;
    try {
      const report = await first.runtime.run(director, {
        trigger: { type: "message", payload: "before restart" },
      });
      runId = report.runId;
      expect(report.status).toBe("running");

      const stored = await first.runtime.events(runId, { stored: true });
      const hydrated = await first.runtime.events(runId);
      firstEventCount = hydrated.length;
      expect(firstEventCount).toBeGreaterThan(0);

      // Verify the >16 KiB payload spilled out of the stored log into SQLite blobs.
      expect(JSON.stringify(stored)).not.toContain(largePayload);
      expect(JSON.stringify(hydrated)).toContain(largePayload);
    } finally {
      await first.close();
    }

    // Reopen a fresh LocalRuntime + bun:sqlite connection against the exact same core.db.
    const second = openCoreRuntime({
      dbPath: corePath,
      directors: [director],
      inference: createInferenceScripted({
        script: [say("resumed after restart")],
      }),
    });

    try {
      const persistedEvents = await second.runtime.events(runId);
      expect(persistedEvents.length).toBe(firstEventCount);
      expect(JSON.stringify(persistedEvents)).toContain(largePayload);

      await second.runtime.send(runId, "after restart");
      const resumed = await second.runtime.run(runId);
      expect(resumed.status).toBe("running");

      const state = await second.runtime.state(runId);
      const texts = state.conversation.flatMap((entry) =>
        entry.turn.content.flatMap((block) =>
          block.type === "text" ? [block.text] : [],
        ),
      );
      expect(texts).toContain("before restart");
      expect(texts).toContain(largePayload);
      expect(texts).toContain("after restart");
      expect(texts).toContain("resumed after restart");
    } finally {
      await second.close();
    }
  });

  test("2. Core approval and answer gates pause and resume across restart on core.db", async () => {
    const dir = makeTempDir();
    const corePath = join(dir, "core.db");
    let deployExecutions = 0;

    const { definitions, port: toolsPort } = makeLocalToolsPort([
      {
        name: "deploy",
        description: "Deploys a build to production.",
        inputSchema: {
          type: "object",
          properties: { target: { type: "string" } },
          required: ["target"],
        },
        handler: (args) => {
          deployExecutions += 1;
          return `deployed:${String(args["target"])}`;
        },
      },
    ]);

    const askOnDeployAccess = {
      async decide(request: { action: string; resource: string }) {
        if (request.action.includes("deploy")) {
          return {
            ok: true as const,
            output: {
              decision: "ask" as const,
              matched: [{ grantId: "e2e-deploy-approval" }],
              reason: "Confirm production deploy.",
              request: { tool: "deploy" },
            },
          };
        }
        return {
          ok: true as const,
          output: {
            decision: "allow" as const,
            matched: [{ grantId: "default-allow" }],
          },
        };
      },
    };

    const gatedDirector = defineBuilderDirector({
      id: "e2e/gated-agent",
      systemPrompt: "Deploy when approved and ask for a release note.",
      model: TEST_MODEL,
      tools: definitions,
      after: (ctx) => {
        if (!ctx.answer) {
          return {
            ask: { prompt: "Provide a release note before finishing." },
          };
        }
        const note =
          typeof ctx.answer.content === "string"
            ? ctx.answer.content
            : "confirmed";
        if (note === "ship-it") return undefined;
        return { show: `Release note received: ${note}` };
      },
    });

    // Phase 1: Agent calls deploy -> pauses on an approval gate.
    const first = openCoreRuntime({
      dbPath: corePath,
      directors: [gatedDirector],
      tools: toolsPort,
      access: askOnDeployAccess,
      inference: createInferenceScripted({
        script: [
          callTool("deploy", { target: "prod" }),
          say("Deployed to prod."),
        ],
      }),
    });

    let runId: string;
    try {
      const report = await first.runtime.run(gatedDirector, {
        trigger: { type: "message", payload: "Deploy now" },
      });
      runId = report.runId;
      expect(report.status).toBe("running");
      expect(deployExecutions).toBe(0);

      const open = await first.runtime.gates({ runId });
      expect(open).toHaveLength(1);
      expect(open[0]?.type).toBe("approval");
    } finally {
      await first.close();
    }

    // Phase 2: Reopen core.db, approve the persisted approval gate -> tool runs -> pauses on answer gate.
    const second = openCoreRuntime({
      dbPath: corePath,
      directors: [gatedDirector],
      tools: toolsPort,
      access: askOnDeployAccess,
      inference: createInferenceScripted({
        script: [say("Deployed to prod.")],
      }),
    });

    try {
      const openBeforeApprove = await second.runtime.gates({ runId });
      expect(openBeforeApprove).toHaveLength(1);
      expect(openBeforeApprove[0]?.type).toBe("approval");

      await second.runtime.answer(openBeforeApprove[0], {
        decision: "approved",
        reason: "Approved by operator",
      });
      const pausedOnAnswer = await second.runtime.run(runId);
      expect(pausedOnAnswer.status).toBe("running");
      expect(deployExecutions).toBe(1);

      const openAnswerGates = await second.runtime.gates({ runId });
      expect(openAnswerGates).toHaveLength(1);
      expect(openAnswerGates[0]?.type).toBe("answer");
    } finally {
      await second.close();
    }

    // Phase 3: Reopen core.db again, answer the persisted answer gate -> run settles cleanly with no open gates.
    const third = openCoreRuntime({
      dbPath: corePath,
      directors: [gatedDirector],
      tools: toolsPort,
      access: askOnDeployAccess,
      inference: createInferenceScripted({ script: [] }),
    });

    try {
      const openAnswerGates = await third.runtime.gates({ runId });
      expect(openAnswerGates).toHaveLength(1);
      expect(openAnswerGates[0]?.type).toBe("answer");

      await third.runtime.answer(openAnswerGates[0], {
        content: "ship-it",
      });
      const resumed = await third.runtime.run(runId);
      expect(resumed.status).toBe("running");
      expect(await third.runtime.gates({ runId })).toHaveLength(0);

      const state = await third.runtime.state(runId);
      const texts = state.conversation.flatMap((entry) =>
        entry.turn.content.flatMap((block) =>
          block.type === "text" ? [block.text] : [],
        ),
      );
      expect(texts).toContain("Deployed to prod.");
    } finally {
      await third.close();
    }
  });

  test("3. Pure before() thrash steering emits { show } at 3 consecutive failures and { fail } at 5", async () => {
    const dir = makeTempDir();
    const corePath = join(dir, "core.db");

    const { definitions, port: toolsPort } = makeLocalToolsPort([
      {
        name: "shell",
        description: "Runs a shell command.",
        inputSchema: {
          type: "object",
          properties: { command: { type: "string" } },
          required: ["command"],
        },
        handler: () => "exit code 1\nbuild failed",
      },
    ]);

    const thrashDirector = defineBuilderDirector({
      id: "e2e/thrash-steering",
      systemPrompt: "Fix the failing build.",
      model: TEST_MODEL,
      tools: definitions,
    });

    const handle = openCoreRuntime({
      dbPath: corePath,
      directors: [thrashDirector],
      tools: toolsPort,
      inference: createInferenceScripted({
        script: [
          callTool("shell", { command: "bun run build" }),
          callTool("shell", { command: "bun run build" }),
          callTool("shell", { command: "bun run build" }),
          callTool("shell", { command: "bun run build" }),
          callTool("shell", { command: "bun run build" }),
          say("Unreachable"),
        ],
      }),
    });

    try {
      const report = await handle.runtime.run(thrashDirector, {
        trigger: { type: "message", payload: "Run build" },
      });
      expect(report.status).toBe("failed");
      expect(report.error?.code).toBe("thrash-halt");

      const state = await handle.runtime.state(report.runId);
      const steeringMessages = state.conversation
        .filter((entry) => entry.turn.role === "user")
        .flatMap((entry) =>
          entry.turn.content.flatMap((block) =>
            block.type === "text" ? [block.text] : [],
          ),
        )
        .filter((text) => text.startsWith("[Repeated failure ("));

      expect(steeringMessages.some((msg) => msg.includes("3/5"))).toBe(true);
      expect(steeringMessages.some((msg) => msg.includes("4/5"))).toBe(true);
    } finally {
      await handle.close();
    }
  });

  test("4. Secrets + createSandboxIsolation sealed-envelope round-trip opens secret in sandbox memory only", async () => {
    await migrate();
    const dir = makeTempDir();
    const corePath = join(dir, "core.db");
    const tenantId = `ws-e2e-${crypto.randomUUID().slice(0, 8)}`;
    const secretValue = "sk-e2e-sealed-sandbox-secret-9999";
    const secretName = "DEPLOY_TOKEN";

    const vault = await Vault.open(join(dir, "vault.key"));
    await vault.addCredential({
      tenantId,
      providerId: "custom",
      name: "deploy-token",
      type: "api_key",
      secret: secretValue,
    });

    const inspectSecretTool: SandboxTool = {
      name: "inspect-secret",
      description:
        "Reads a delivered credential from runner memory and confirms process.env has no leak.",
      inputSchema: {
        type: "object",
        properties: { name: { type: "string" } },
        required: ["name"],
      },
      handler: (args, use) => {
        const name = String(args["name"]);
        return {
          fromMemory: use.credential(name) ?? null,
          inEnv: process.env[name] !== undefined,
          pid: process.pid,
        };
      },
    };

    const isolation = createSandboxIsolation({ tools: [inspectSecretTool] });
    const core = openCoreRuntime({ dbPath: corePath, vault, isolation });
    const secrets = createVaultSecrets({
      vault,
      crypto: core.crypto,
      tenantId,
    });
    const signal = AbortSignal.timeout(15_000);

    const makeContext = (intentId: string) => ({
      runId: "run-e2e-secrets-isolation",
      intentId,
      directorRef: "e2e/isolated-secrets",
      labels: { tenantId },
      bytes: {
        open: () =>
          Promise.reject(new Error("unused in secrets isolation test")),
      },
    });

    try {
      const started = await isolation.start(
        { spec: {} },
        makeContext("intent-start"),
        signal,
      );
      expect(started.ok).toBe(true);
      if (!started.ok) throw new Error(started.error.message);

      const { sidecarId, publicKey } = started.output;
      const resolved = await secrets.resolve(
        { handle: "deploy-token", agent: "e2e/isolated-secrets" },
        makeContext("intent-resolve"),
        signal,
      );
      expect(resolved.ok).toBe(true);
      if (!resolved.ok) throw new Error(resolved.error.message);

      const sealed = await secrets.seal(
        {
          credentialId: resolved.output.credentialId,
          version: resolved.output.version,
          recipientPublicKey: publicKey,
          agent: "e2e/isolated-secrets",
        },
        makeContext("intent-seal"),
        signal,
      );
      expect(sealed.ok).toBe(true);
      if (!sealed.ok) throw new Error(sealed.error.message);
      expect(sealed.output.envelope).not.toContain(secretValue);

      const delivered = await isolation.deliver(
        { sidecarId, envelope: sealed.output.envelope, name: secretName },
        makeContext("intent-deliver"),
        signal,
      );
      expect(delivered.ok).toBe(true);
      if (!delivered.ok) throw new Error(delivered.error.message);
      expect(delivered.output.envelopeHash).toBe(sealed.output.envelopeHash);

      const called = await isolation.call(
        {
          sidecarId,
          call: {
            id: "call-inspect-1",
            name: "inspect-secret",
            arguments: { name: secretName },
          },
          grants: [],
        },
        makeContext("intent-call"),
        signal,
      );
      expect(called.ok).toBe(true);
      if (!called.ok) throw new Error(called.error.message);
      expect(called.output.result.isError).toBeUndefined();
      expect(called.output.result.content).toEqual({
        fromMemory: secretValue,
        inEnv: false,
        pid: expect.any(Number),
      });
      const content = called.output.result.content as { pid: number };
      expect(content.pid).not.toBe(process.pid);

      const stopped = await isolation.stop(
        { sidecarId },
        makeContext("intent-stop"),
        signal,
      );
      expect(stopped.ok).toBe(true);
    } finally {
      await core.close();
      await isolation[Symbol.asyncDispose]();
    }
  });

  test("5. createWorkspaceAccess allows tool:shell for workspace members and denies missing/non-member principals", async () => {
    const memberships = new Map<
      string,
      readonly ("owner" | "admin" | "member")[]
    >([
      ["ws-access:u-owner", ["owner"]],
      ["ws-access:u-admin", ["admin"]],
      ["ws-access:u-member", ["member"]],
    ]);
    const access = createWorkspaceAccess({
      rolesFor: (tenantId, principalId) =>
        memberships.get(`${tenantId}:${principalId}`) ?? [],
    });
    const signal = new AbortController().signal;
    const baseContext = {
      runId: "run-access-shell",
      intentId: "intent-shell",
      directorRef: "coordinator",
      bytes: { open: () => Promise.reject(new Error("unused")) },
    };

    for (const principal of ["u-owner", "u-admin"]) {
      const allowed = await access.decide(
        { agent: "coordinator", action: "tool:shell", resource: "shell" },
        { ...baseContext, principal, labels: { tenantId: "ws-access" } },
        signal,
      );
      expect(allowed.ok).toBe(true);
      if (!allowed.ok) throw new Error("expected allowed decide ok");
      expect(allowed.output.decision).toBe("allow");
    }

    for (const principal of ["u-member", "u-outsider"]) {
      const denied = await access.decide(
        { agent: "coordinator", action: "tool:shell", resource: "shell" },
        { ...baseContext, principal, labels: { tenantId: "ws-access" } },
        signal,
      );
      expect(denied.ok).toBe(true);
      if (!denied.ok) throw new Error("expected denied decide ok");
      expect(denied.output.decision).toBe("deny");
    }

    const missingPrincipal = await access.decide(
      { agent: "coordinator", action: "tool:shell", resource: "shell" },
      { ...baseContext, labels: { tenantId: "ws-access" } },
      signal,
    );
    expect(missingPrincipal.ok).toBe(true);
    if (!missingPrincipal.ok) {
      throw new Error("expected missingPrincipal decide ok");
    }
    expect(missingPrincipal.output.decision).toBe("deny");

    // End-to-end through createBuilderAgent + openCoreRuntime with principal & labels wired into runtime.run.
    const dir = makeTempDir();
    const corePath = join(dir, "core.db");
    let shellCalls = 0;
    const shellTool = {
      name: "shell",
      description: "Runs a shell command.",
      inputSchema: {
        type: "object",
        properties: { command: { type: "string" } },
        required: ["command"],
      },
      handler: () => {
        shellCalls += 1;
        return "exit code 0\nok";
      },
    };
    const core = openCoreRuntime({
      dbPath: corePath,
      access,
      inference: createInferenceScripted({
        script: [
          callTool("shell", { command: "echo hi" }),
          say("done"),
          callTool("shell", { command: "echo denied" }),
          say("blocked"),
        ],
      }),
    });
    try {
      const ownerAgent = createBuilderAgent({
        id: "coordinator",
        principal: "u-owner",
        labels: { tenantId: "ws-access", projectId: "p-access" },
        systemPrompt: "Run shell.",
        model: TEST_MODEL,
        runtime: core.runtime,
        tools: [shellTool],
      });
      const sent = await ownerAgent.send("Run echo");
      expect(sent.error).toBeUndefined();
      expect(sent.reply).toBe("done");
      expect(shellCalls).toBe(1);

      const outsiderAgent = createBuilderAgent({
        id: "coordinator-outsider",
        principal: "u-outsider",
        labels: { tenantId: "ws-access", projectId: "p-access" },
        systemPrompt: "Run shell.",
        model: TEST_MODEL,
        runtime: core.runtime,
        tools: [shellTool],
      });
      const deniedSent = await outsiderAgent.send("Run echo as outsider");
      expect(deniedSent.reply).toBe("blocked");
      expect(shellCalls).toBe(1);
    } finally {
      await core.close();
    }
  });

  test("6. Graceful close and reopen on same core.db executes Turn 2 cleanly without stale Turn 1 echo or run.cancelled", async () => {
    const dir = makeTempDir();
    const corePath = join(dir, "core.db");

    const director = defineBuilderDirector({
      id: "coordinator",
      systemPrompt: "You reply concisely.",
      model: TEST_MODEL,
    });

    // Turn 1: open runtime, send Turn 1, then close handle without poisoning inbox with cancel().
    const first = openCoreRuntime({
      dbPath: corePath,
      directors: [director],
      inference: createInferenceScripted({ script: [say("turn-one-reply")] }),
    });

    let savedRunId: string;
    try {
      const agent1 = createBuilderAgent({
        id: "coordinator",
        systemPrompt: "You reply concisely.",
        model: TEST_MODEL,
        runtime: first.runtime,
      });
      const turn1 = await agent1.send("hello turn 1");
      expect(turn1.error).toBeUndefined();
      expect(turn1.reply).toBe("turn-one-reply");
      expect(turn1.report.status).toBe("running");
      expect(agent1.runId).toBeDefined();
      savedRunId = agent1.runId!;
      await agent1.close();
    } finally {
      await first.close();
    }

    // Turn 2: reopen fresh runtime on same core.db with savedRunId -> Turn 2 executes live inference cleanly.
    const second = openCoreRuntime({
      dbPath: corePath,
      directors: [director],
      inference: createInferenceScripted({ script: [say("turn-two-reply")] }),
    });

    try {
      const agent2 = createBuilderAgent({
        id: "coordinator",
        runId: savedRunId,
        systemPrompt: "You reply concisely.",
        model: TEST_MODEL,
        runtime: second.runtime,
      });
      const turn2 = await agent2.send("hello turn 2");
      expect(turn2.error).toBeUndefined();
      expect(turn2.report.status).toBe("running");
      expect(turn2.reply).toBe("turn-two-reply");
      expect(turn2.reply).not.toBe("turn-one-reply");
      expect(agent2.runId).toBe(savedRunId);
      await agent2.close();
    } finally {
      await second.close();
    }

    // Also verify recovery if a run was previously poisoned with an undriven cancel or missing director.
    const third = openCoreRuntime({
      dbPath: corePath,
      directors: [director],
      inference: createInferenceScripted({
        script: [say("fresh-recovered-reply")],
      }),
    });

    try {
      await third.runtime.cancel(savedRunId, { reason: "poisoned_inbox" });
      const agent3 = createBuilderAgent({
        id: "coordinator",
        runId: savedRunId,
        systemPrompt: "You reply concisely.",
        model: TEST_MODEL,
        runtime: third.runtime,
      });
      const turn3 = await agent3.send("recover after poison");
      expect(turn3.error).toBeUndefined();
      expect(turn3.report.status).toBe("running");
      expect(turn3.reply).toBe("fresh-recovered-reply");
      expect(agent3.runId).not.toBe(savedRunId);
      await agent3.close();
    } finally {
      await third.close();
    }
  });

  test("7. deleteCoreRun removes open Core run events and spilled blobs from core.db with zero orphaned rows", async () => {
    const dir = makeTempDir();
    const corePath = join(dir, "core.db");
    const bigBlob = `DELETE-BLOB-${"Z".repeat(24_000)}`;

    const director = defineBuilderDirector({
      id: "coordinator",
      systemPrompt: "You reply concisely.",
      model: TEST_MODEL,
    });

    const first = openCoreRuntime({
      dbPath: corePath,
      directors: [director],
      inference: createInferenceScripted({ script: [say(bigBlob)] }),
    });

    let runId: string;
    try {
      const report = await first.runtime.run(director, {
        trigger: { type: "message", payload: "create big blob" },
      });
      runId = report.runId;
      expect(report.status).toBe("running");
    } finally {
      await first.close();
    }

    const inspectBefore = openSqliteDatabase(corePath);
    try {
      const eventsBefore = inspectBefore
        .query<{ count: number }, [string]>(
          "SELECT COUNT(*) AS count FROM events WHERE run_id = ?",
        )
        .get(runId);
      const blobsBefore = inspectBefore
        .query<{ count: number }, [string]>(
          "SELECT COUNT(*) AS count FROM blobs WHERE run_id = ?",
        )
        .get(runId);
      expect(eventsBefore?.count ?? 0).toBeGreaterThan(0);
      expect(blobsBefore?.count ?? 0).toBeGreaterThan(0);
    } finally {
      inspectBefore.close();
    }

    // Reopen without directors (mirroring project DELETE after session close) and delete the open run.
    const cleanup = openCoreRuntime({ dbPath: corePath });
    try {
      await deleteCoreRun(cleanup, runId);
    } finally {
      await cleanup.close();
    }

    const inspectAfter = openSqliteDatabase(corePath);
    try {
      const eventsAfter = inspectAfter
        .query<{ count: number }, [string]>(
          "SELECT COUNT(*) AS count FROM events WHERE run_id = ?",
        )
        .get(runId);
      const blobsAfter = inspectAfter
        .query<{ count: number }, [string]>(
          "SELECT COUNT(*) AS count FROM blobs WHERE run_id = ?",
        )
        .get(runId);
      expect(eventsAfter?.count).toBe(0);
      expect(blobsAfter?.count).toBe(0);
    } finally {
      inspectAfter.close();
    }
  });
});
