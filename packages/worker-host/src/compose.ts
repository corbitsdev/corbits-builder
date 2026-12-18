import type {
  AgentAdapters,
  AgentDirector,
} from "@corbits-builder/agent-runtime";
import type {
  Provider,
  ProviderBinding,
} from "@corbits-builder/inference-providers";
import type { Tool } from "@corbits-experimental/core-adapter-kit";
import { createExecutor } from "@corbits-experimental/core-executor";
import type {
  Director,
  ExecutorFactory,
} from "@corbits-experimental/core-protocol";
import { createWorker } from "@corbits-experimental/core-worker";
import { accessPort } from "./access.ts";
import type { WorkerHost, WorkerHostOptions } from "./contract.ts";
import { inferencePort } from "./inference.ts";
import { mcpSessions, type McpSessions } from "./mcp.ts";
import { toolsPort } from "./tools.ts";

/**
 * How a Builder director becomes Core's and how a binding becomes a provider: agent-runtime's and
 * inference-providers' functions in production, so a test can run the worker's ports on directors
 * and a provider of its own.
 */
export type WorkerSeam = {
  coreDirector(director: AgentDirector): Director;
  coreTools(director: AgentDirector): readonly Tool[];
  moduleAdapters(
    adapters: AgentAdapters,
    onError: (error: unknown, runId?: string) => void,
  ): Readonly<Record<string, unknown>>;
  createProvider(binding: ProviderBinding): Provider;
};

// A run's MCP sessions live as long as this worker holds its lease: a cycle that ends has released
// it (after `lingerMs` at rest), and the next cycle, here or on another worker, connects anew.
function releasingSessions(
  sessions: McpSessions,
): (inner: ExecutorFactory) => ExecutorFactory {
  return (inner) => (options) => {
    const executor = inner(options);
    return {
      async run(runId) {
        try {
          return await executor.run(runId);
        } finally {
          await sessions.release(runId);
        }
      },
      stop: () => executor.stop(),
    };
  };
}

export function composeWorkerHost(
  options: WorkerHostOptions,
  seam: WorkerSeam,
): WorkerHost {
  const { endpoint, onError } = options;
  const coreTools = new Map(
    options.directors.map((director) => [
      director.ref,
      seam.coreTools(director),
    ]),
  );
  const sessions = mcpSessions({ mcp: options.mcp, onError });
  const worker = createWorker({
    endpoint: endpoint.endpoint,
    token: endpoint.token,
    ...(endpoint.fetch === undefined ? {} : { fetch: endpoint.fetch }),
    ...(endpoint.insecure === true ? { insecure: true } : {}),
    directors: options.directors.map((director) => seam.coreDirector(director)),
    ports: {
      ...seam.moduleAdapters(options.adapters, onError),
      inference: inferencePort({
        models: options.models,
        deltas: options.deltas,
        provider: (binding) => seam.createProvider(binding),
        onError,
      }),
      access: accessPort({
        policy: options.policy,
        onError,
      }),
      tools: toolsPort({
        toolsOf: (ref) => coreTools.get(ref) ?? [],
        sessions,
        onError,
      }),
    },
    executor: releasingSessions(sessions)(createExecutor),
    concurrency: options.concurrency,
    lingerMs: options.lingerMs,
    onError,
  });
  let disposed: Promise<void> | undefined;
  return {
    stopped: worker.stopped,
    [Symbol.asyncDispose]: () =>
      (disposed ??= (async () => {
        try {
          await worker[Symbol.asyncDispose]();
        } finally {
          await sessions.releaseAll();
        }
      })()),
  };
}
