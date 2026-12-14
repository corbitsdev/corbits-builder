import {
  createToolsFromHandlers,
  type Tool,
} from "@corbits-experimental/core-adapter-kit";
import type {
  ToolDefinition,
  Tools,
} from "@corbits-experimental/core-protocol";
import type { McpSession, McpSessions } from "./mcp.ts";
import { runRefOf } from "@corbits-builder/agent-runtime";

export type ToolsPortOptions = {
  /** The Core tools, with their handlers, a run of `directorRef` carries. */
  readonly toolsOf: (directorRef: string) => readonly Tool[];
  readonly sessions: McpSessions;
  onError(error: unknown, runId?: string): void;
};

/**
 * Core's tools port: a run is offered its own director's tools, then the tools of the MCP servers
 * its agent may use. A single run's agent lists once, at its start, so a server that cannot list
 * is left out with an error reported rather than failing the run, which would end the agent for a
 * search tool. An open conversation's director declares its own tools and lists none.
 */
export function toolsPort(options: ToolsPortOptions): Tools {
  const { toolsOf, sessions, onError } = options;
  const ports = new Map<string, Tools>();
  const ownPort = (directorRef: string): Tools => {
    let port = ports.get(directorRef);
    if (port === undefined) {
      port = createToolsFromHandlers({ tools: toolsOf(directorRef) });
      ports.set(directorRef, port);
    }
    return port;
  };
  const listed = async (
    session: McpSession,
    ...call: Parameters<Tools["list"]>
  ): Promise<readonly ToolDefinition[]> => {
    const result = await session.port.list(...call);
    if (result.ok) {
      return result.output.tools.map((tool) => ({
        ...tool,
        name: session.prefix + tool.name,
      }));
    }
    const [, context, signal] = call;
    if (!signal.aborted) {
      onError(
        new Error(`mcp server ${session.name}: ${result.error.message}`),
        context.runId,
      );
    }
    return [];
  };
  return {
    async list(input, context, signal) {
      const own = await ownPort(context.directorRef).list(
        input,
        context,
        signal,
      );
      if (!own.ok) return own;
      const servers = await sessions.of(runRefOf(context), signal);
      const theirs = await Promise.all(
        servers.map((session) => listed(session, input, context, signal)),
      );
      return {
        ok: true,
        output: { tools: [...own.output.tools, ...theirs.flat()] },
      };
    },
    async run(input, context, signal) {
      const { call } = input;
      const own = toolsOf(context.directorRef);
      if (!own.some((tool) => tool.name === call.name)) {
        const servers = await sessions.of(runRefOf(context), signal);
        const session = servers.find((candidate) =>
          call.name.startsWith(candidate.prefix),
        );
        if (session !== undefined) {
          const name = call.name.slice(session.prefix.length);
          return session.port.run(
            { ...input, call: { ...call, name } },
            context,
            signal,
          );
        }
      }
      return ownPort(context.directorRef).run(input, context, signal);
    },
  };
}
