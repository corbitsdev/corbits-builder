import type { RunRef } from "@corbits-builder/agent-runtime";
import {
  createToolsMcp,
  type McpServer,
} from "@corbits-experimental/core-adapter-tools-mcp";
import type { Tools } from "@corbits-experimental/core-protocol";
import type { McpServerSpec, McpServers } from "./contract.ts";

/** One MCP server's tools port for one run; its tools are offered as `<name>__<tool>`. */
export type McpSession = {
  readonly name: string;
  readonly prefix: string;
  readonly port: Tools & AsyncDisposable;
};

export interface McpSessions {
  /** The run's sessions, connected on first use and kept until `release`. */
  of(run: RunRef, signal: AbortSignal): Promise<readonly McpSession[]>;
  release(runId: string): Promise<void>;
  releaseAll(): Promise<void>;
}

const serverOf = (spec: McpServerSpec): McpServer => ({
  url: spec.url,
  ...(spec.headers === undefined ? {} : { headers: spec.headers }),
});

const PREFIX_SEPARATOR = "__";

/**
 * MCP sessions held per run id. Each server gets its own Core tools port, so the `<name>__` prefix
 * is applied the same way whether a run has one server or several.
 */
export function mcpSessions(options: {
  readonly mcp: McpServers;
  onError(error: unknown, runId?: string): void;
}): McpSessions {
  const { mcp, onError } = options;
  const held = new Map<string, Promise<readonly McpSession[]>>();
  const open = async (
    run: RunRef,
    signal: AbortSignal,
  ): Promise<readonly McpSession[]> => {
    const specs = await mcp.servers(run, signal);
    return specs.map((spec): McpSession => {
      const port = createToolsMcp({ servers: { [spec.name]: serverOf(spec) } });
      return { name: spec.name, prefix: spec.name + PREFIX_SEPARATOR, port };
    });
  };
  const dispose = async (
    sessions: Promise<readonly McpSession[]> | undefined,
  ): Promise<void> => {
    const opened = await sessions?.catch(() => []);
    await Promise.all(
      (opened ?? []).map((session) => session.port[Symbol.asyncDispose]()),
    );
  };
  return {
    async of(run, signal) {
      let sessions = held.get(run.runId);
      if (sessions === undefined) {
        sessions = open(run, signal);
        held.set(run.runId, sessions);
      }
      try {
        return await sessions;
      } catch (error) {
        // A failed read is not kept, so the run's next call asks again.
        if (held.get(run.runId) === sessions) held.delete(run.runId);
        if (!signal.aborted) onError(error, run.runId);
        return [];
      }
    },
    async release(runId) {
      const sessions = held.get(runId);
      held.delete(runId);
      await dispose(sessions);
    },
    async releaseAll() {
      const all = [...held.values()];
      held.clear();
      await Promise.all(all.map(dispose));
    },
  };
}
