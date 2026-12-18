import { fileURLToPath } from "node:url";
import { type } from "arktype";
import { getLogger } from "@corbits-builder/log";
import { requestErrorMetadata } from "../request-error.ts";
import { hostEnv, jsonLines, stderrTail, stopChild } from "./host-process.ts";
import {
  BuildExecutionError,
  type DevApp,
  type Running,
} from "./posix-sandbox.ts";
import {
  SandboxAnswer,
  SandboxOpened,
  type SandboxHostConfig,
  type SandboxRequest,
} from "./sandbox-protocol.ts";
import { ToolCallResult, type ToolCall } from "./tool-call.ts";

const log = getLogger(["corbits-builder", "hub", "sandbox"]);
const HOST = fileURLToPath(new URL("./sandbox-host.ts", import.meta.url));
// A host asked to stop is killed if it has not stopped this much later.
const STOP_MS = 10_000;

type Body<M extends SandboxRequest["method"]> = Omit<
  Extract<SandboxRequest, { method: M }>,
  "id" | "method"
>;

/** One workspace's sandbox, held by a host process of its own; every call crosses to it. */
export type Sandbox = {
  run(call: ToolCall, signal: AbortSignal): Promise<ToolCallResult>;
  /** Runs one of the workspace's extra commands beside the agent's calls. */
  command(
    name: string,
    args: readonly string[],
    signal: AbortSignal,
  ): Promise<{ exitCode: number | null; output: string }>;
  /** Starts the program that keeps running, or answers the one running; see the executor's app(). */
  app(next?: Running): Promise<DevApp>;
  appState(): Promise<DevApp | undefined>;
  /** What the running app complained of since the last call. */
  reports(): Promise<string[]>;
  /** The coder's browser MCP server's URL, started on first use. */
  browser(): Promise<string>;
  restartApp(): Promise<DevApp | undefined>;
  /** Whether the host process is still serving. */
  alive(): boolean;
  dispose(): Promise<void>;
};

const Command = type({ exitCode: "number | null", output: "string" });
const Reports = type("string[]");

/**
 * Starts the workspace's sandbox host and answers once its sandbox is open. A sandbox that cannot
 * open throws the host's reason.
 */
export async function openSandbox(config: SandboxHostConfig): Promise<Sandbox> {
  const child = Bun.spawn([process.execPath, HOST, JSON.stringify(config)], {
    env: hostEnv(),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const stderr = stderrTail(child.stderr, (error) =>
    log.warn("Reading the sandbox host's stderr failed", {
      ...requestErrorMetadata(error),
    }),
  );

  const waiting = new Map<number, PromiseWithResolvers<unknown>>();
  const opened = Promise.withResolvers<void>();
  let nextId = 1;
  let closed = false;
  const gone = () =>
    new BuildExecutionError(
      closed
        ? "sandbox_closed"
        : `sandbox_host_exited: ${stderr.join("\n").slice(-2000)}`,
    );

  void (async () => {
    let first = true;
    try {
      for await (const parsed of jsonLines(child.stdout)) {
        if (first) {
          first = false;
          const state = SandboxOpened(parsed);
          if (state instanceof type.errors)
            opened.reject(new BuildExecutionError("sandbox_host_garbled"));
          else if (state.opened) opened.resolve();
          else opened.reject(new BuildExecutionError(state.error));
          continue;
        }
        const answer = SandboxAnswer(parsed);
        if (answer instanceof type.errors) {
          log.warn("Skipped a sandbox host line", { issue: answer.summary });
          continue;
        }
        const waiter = waiting.get(answer.id);
        waiting.delete(answer.id);
        if (answer.ok) waiter?.resolve(answer.value);
        else waiter?.reject(new BuildExecutionError(answer.error));
      }
    } catch (error) {
      log.warn("Reading the sandbox host failed", requestErrorMetadata(error));
    }
    await child.exited;
    const error = gone();
    opened.reject(error);
    for (const waiter of waiting.values()) waiter.reject(error);
    waiting.clear();
  })();

  try {
    await opened.promise;
  } catch (error) {
    // A host that answered anything but opened may still be running and holding the workspace.
    closed = true;
    await stopChild(child, STOP_MS);
    throw error;
  }

  async function ask<M extends SandboxRequest["method"]>(
    method: M,
    body: Body<M>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (closed || child.exitCode !== null) throw gone();
    signal?.throwIfAborted();
    const id = nextId++;
    const waiter = Promise.withResolvers<unknown>();
    waiting.set(id, waiter);
    const cancel = () => {
      child.stdin.write(`${JSON.stringify({ cancel: id })}\n`);
      void child.stdin.flush();
    };
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      child.stdin.write(`${JSON.stringify({ id, method, ...body })}\n`);
      await child.stdin.flush();
      return await waiter.promise;
    } finally {
      signal?.removeEventListener("abort", cancel);
      waiting.delete(id);
    }
  }

  const devApp = (value: unknown) => value as DevApp;

  return {
    run: async (call, signal) =>
      ToolCallResult.assert(await ask("run", { call }, signal)),
    command: async (name, args, signal) =>
      Command.assert(await ask("command", { name, args: [...args] }, signal)),
    app: async (next) => devApp(await ask("app", { next: next ?? null })),
    appState: async () => {
      const state = await ask("appState", {});
      return state === null ? undefined : devApp(state);
    },
    reports: async () => Reports.assert(await ask("reports", {})),
    browser: async () => type("string").assert(await ask("browser", {})),
    restartApp: async () => {
      const state = await ask("restartApp", {});
      return state === null ? undefined : devApp(state);
    },
    alive: () => !closed && child.exitCode === null,
    async dispose() {
      if (closed) return;
      closed = true;
      await stopChild(child, STOP_MS);
    },
  };
}
