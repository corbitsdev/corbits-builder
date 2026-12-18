// The MCP servers a run's agent may use: Exa's web search for a role that declares `web`, and the
// browser for an agent whose app workspace has one, started inside that workspace's sandbox.
import type { RunRef } from "@corbits-builder/agent-runtime";
import type { Agent } from "@corbits-builder/plugin-host/catalog";
import type { McpServerSpec, McpServers } from "@corbits-builder/worker-host";
import { WEB_SEARCH_SERVER, WEB_SEARCH_TOOL } from "../config/mcp.ts";
import type { HubServices } from "../services.ts";
import { projectOf } from "../runs/labels.ts";

export type McpServices = Pick<HubServices, "delegation" | "workspaces">;

/** The browser's MCP server for one workspace slot, its command confined to that slot's sandbox. */
export type BrowserServer = (workspace: {
  readonly projectId: string;
  readonly slot: string;
  readonly directory: string;
}) => McpServerSpec | Promise<McpServerSpec>;

export function mcpServers(options: {
  readonly services: McpServices;
  /** The agent package a director runs; undefined for the coordinator. */
  agentOf(directorRef: string): Agent | undefined;
  readonly browserServer: BrowserServer;
  /** A server that could not be started for the run, which then runs without it. */
  failed(error: unknown, runId: string): void;
}): McpServers {
  const { services, agentOf, browserServer, failed } = options;

  const browser = async (run: RunRef): Promise<McpServerSpec> => {
    const action = await services.delegation.actionOf(run.runId);
    if (action === undefined) {
      throw new Error(`run ${run.runId} has no action, so no workspace slot`);
    }
    const projectId = projectOf(run);
    // Core lists a run's tools before its first model call, when no workspace tool has opened the
    // slot yet, and the browser runs inside the slot's sandbox.
    const { directory } = await services.workspaces.open({
      runId: run.runId,
      projectId,
      role: action.role,
      slot: action.slot,
    });
    return browserServer({ projectId, slot: action.slot, directory });
  };

  return {
    async servers(run) {
      const agent = agentOf(run.directorRef);
      if (agent === undefined) return [];
      const servers: McpServerSpec[] = [];
      if (agent.role.tools.includes(WEB_SEARCH_TOOL))
        servers.push(WEB_SEARCH_SERVER);
      // A browser that cannot start leaves the agent its other servers.
      if (agent.workspace?.kind === "app" && agent.workspace.browser)
        try {
          servers.push(await browser(run));
        } catch (error) {
          failed(error, run.runId);
        }
      return servers;
    },
  };
}
