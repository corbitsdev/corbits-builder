import type { McpServerSpec } from "@corbits-builder/worker-host";
import type { CodingWorkspaces } from "./coding-tool-dispatch.ts";

/** The name the browser's tools are offered under, as `browser__<tool>`. */
export const BROWSER_SERVER = "browser";

/**
 * The coder's browser as an MCP server for one open workspace slot: Playwright's, started inside
 * that slot's own sandbox so it reaches the dev app the coder runs there and nothing else, and
 * served to the worker over HTTP on loopback.
 */
export const browserServer =
  (workspaces: CodingWorkspaces) =>
  async (slot: { readonly directory: string }): Promise<McpServerSpec> => {
    const session = workspaces.session(slot.directory);
    if (!session)
      throw new Error(
        `workspace_unprepared: no run has ${slot.directory} open`,
      );
    const sandbox = await session.open(AbortSignal.timeout(BROWSER_OPEN_MS));
    return { name: BROWSER_SERVER, url: await sandbox.browser() };
  };

// Opening the sandbox may run the workspace's setup first.
const BROWSER_OPEN_MS = 180_000;
