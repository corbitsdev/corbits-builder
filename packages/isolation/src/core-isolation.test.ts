import { describe, expect, test } from "bun:test";
import { createCryptoWebcrypto } from "@corbits-experimental/core-adapter-crypto-webcrypto";
import {
  envelopeHash,
  type PortContext,
} from "@corbits-experimental/core-protocol";
import {
  buildRunnerArgv,
  createSandboxIsolation,
  SANDBOX_RUNNER_PATH,
  spawnSandboxProcess,
  type Tool,
} from "./core-isolation.ts";

function makePortContext(intentId: string): PortContext {
  return {
    runId: "run-isolation-test",
    intentId,
    directorRef: "builder-test",
    bytes: {
      open: () => Promise.reject(new Error("no blobs in test")),
    },
  };
}

const inspectSecretTool: Tool = {
  name: "inspect-secret",
  description:
    "Reads a delivered secret from runner memory and verifies it is absent from process.env",
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string" },
    },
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

describe("createSandboxIsolation", () => {
  test("completes an end-to-end start, seal, deliver, call, and stop round-trip", async () => {
    const cryptoPort = createCryptoWebcrypto();
    const signal = AbortSignal.timeout(15_000);
    await using isolation = createSandboxIsolation({
      tools: [inspectSecretTool],
    });

    // 1. Start returns a 32-byte X25519 public key.
    const started = await isolation.start(
      { spec: {} },
      makePortContext("intent-start"),
      signal,
    );
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    const { sidecarId: runnerId, publicKey } = started.output;
    expect(typeof publicKey).toBe("string");
    expect(Buffer.from(publicKey, "base64").byteLength).toBe(32);

    // 2. Seal a test secret bound to the runner's public key as AAD.
    const secretName = "SANDBOX_TEST_SECRET";
    const secretValue = "sk-live-in-memory-only-secret-value";
    const envelope = await cryptoPort.seal(
      {
        recipientPublicKey: publicKey,
        plaintext: new TextEncoder().encode(secretValue),
        aad: publicKey,
      },
      signal,
    );
    const expectedHash = await envelopeHash(envelope);

    // 3. Deliver acknowledges the exact envelopeHash.
    const delivered = await isolation.deliver(
      { sidecarId: runnerId, envelope, name: secretName },
      makePortContext("intent-deliver"),
      signal,
    );
    expect(delivered.ok).toBe(true);
    if (!delivered.ok) return;
    expect(delivered.output.envelopeHash).toBe(expectedHash);

    // 4. Call runs the tool inside the isolated child process and reads the secret from memory only.
    const called = await isolation.call(
      {
        sidecarId: runnerId,
        call: {
          id: "call-1",
          name: "inspect-secret",
          arguments: { name: secretName },
        },
        grants: [],
      },
      makePortContext("intent-call"),
      signal,
    );
    expect(called.ok).toBe(true);
    if (!called.ok) return;
    expect(called.output.result.isError).toBeUndefined();
    expect(called.output.result.content).toEqual({
      fromMemory: secretValue,
      inEnv: false,
      pid: expect.any(Number),
    });
    const content = called.output.result.content as { pid: number };
    expect(content.pid).not.toBe(process.pid);

    // 5. Stop terminates cleanly and is idempotent.
    const stopped = await isolation.stop(
      { sidecarId: runnerId },
      makePortContext("intent-stop-1"),
      signal,
    );
    expect(stopped.ok).toBe(true);

    const stoppedAgain = await isolation.stop(
      { sidecarId: runnerId },
      makePortContext("intent-stop-2"),
      signal,
    );
    expect(stoppedAgain.ok).toBe(true);

    const afterStop = await isolation.call(
      {
        sidecarId: runnerId,
        call: {
          id: "call-2",
          name: "inspect-secret",
          arguments: { name: secretName },
        },
        grants: [],
      },
      makePortContext("intent-after-stop"),
      signal,
    );
    expect(afterStop.ok).toBe(false);
  });

  test("supports a custom launch callback", async () => {
    const signal = AbortSignal.timeout(15_000);
    let launched = 0;
    await using isolation = createSandboxIsolation({
      launch: () => {
        launched += 1;
        return spawnSandboxProcess([
          process.execPath,
          "--no-env-file",
          SANDBOX_RUNNER_PATH,
        ]);
      },
    });

    const started = await isolation.start(
      { spec: {} },
      makePortContext("intent-custom-start"),
      signal,
    );
    expect(started.ok).toBe(true);
    expect(launched).toBe(1);
    if (!started.ok) return;

    const stopped = await isolation.stop(
      { sidecarId: started.output.sidecarId },
      makePortContext("intent-custom-stop"),
      signal,
    );
    expect(stopped.ok).toBe(true);
  });

  test("builds backend-specific argv for Seatbelt, Docker, Apple Container, and SmolVM", () => {
    const seatbeltArgv = buildRunnerArgv(
      {},
      {
        mode: "seatbelt",
        sandboxSettingsPath: "/tmp/state/sandbox.json",
        cwd: "/tmp/workspace",
      },
    );
    const runner = seatbeltArgv.findIndex((arg) =>
      arg.endsWith("sandbox-run.ts"),
    );
    expect(seatbeltArgv.slice(1, runner)).toEqual([
      "--no-env-file",
      "--config=/tmp/state/bunfig.toml",
    ]);
    expect(seatbeltArgv[runner + 1]).toBe("/tmp/state/sandbox.json");
    expect(seatbeltArgv[runner + 3]).toBe("/tmp/workspace");

    const dockerArgv = buildRunnerArgv(
      { image: "oven/bun:1-alpine", env: { FOO: "bar" } },
      { mode: "docker" },
    );
    expect(dockerArgv.slice(0, 9)).toEqual([
      "docker",
      "run",
      "--rm",
      "--init",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "-i",
      "-e",
      "FOO=bar",
    ]);
    expect(dockerArgv[9]).toBe("oven/bun:1-alpine");

    const appleArgv = buildRunnerArgv(
      { image: "oven/bun:1-alpine", env: { FOO: "bar" } },
      { mode: "apple-container" },
    );
    expect(appleArgv.slice(0, 9)).toEqual([
      "container",
      "run",
      "--rm",
      "--init",
      "--cap-drop",
      "ALL",
      "-i",
      "-e",
      "FOO=bar",
    ]);
    expect(appleArgv[9]).toBe("oven/bun:1-alpine");

    const smolvmArgv = buildRunnerArgv(
      { image: "oven/bun:1-alpine", env: { FOO: "bar" } },
      { mode: "smolvm" },
    );
    expect(smolvmArgv.slice(0, 10)).toEqual([
      "smolvm",
      "machine",
      "run",
      "--image",
      "oven/bun:1-alpine",
      "--block-private",
      "-i",
      "--env",
      "FOO=bar",
      "--",
    ]);
  });
});
