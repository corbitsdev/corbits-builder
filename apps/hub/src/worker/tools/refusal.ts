// How a hub tool answers a call the hub refused: the refusal's code and what the model can act on,
// never the message of a failure that is Builder's own.
import { StartRefusal } from "@corbits-builder/plugin";
import type { ToolResult } from "@corbits-builder/plugin/tools";
import { getLogger } from "@corbits-builder/log";
import { ACCESS_REFUSED_DETAIL } from "@corbits-builder/schemas/check-detail";
import { RequestError } from "../../http/errors.ts";
import { errorMetadata } from "../../request-error.ts";

const log = getLogger(["corbits-builder", "hub", "host-tools"]);

/** A refusal as the model reads it: JSON with the code, the issues and the hint a feature gave. */
export function refusalJson(error: RequestError): string {
  const hint = error.details["hint"];
  return JSON.stringify({
    code: error.code,
    status: error.status,
    ...(error.issues?.length ? { issues: error.issues } : {}),
    ...(typeof hint === "string" ? { hint } : {}),
  });
}

/**
 * The detail of a refusal that says the run may no longer do this work at all: its authority is
 * gone, it lost the grant, or its action was uninstalled. The director lets the agent's reply out
 * then, since holding it only repeats the refusal.
 */
export function accessRefusal(error: unknown): { detail?: unknown } {
  if (!(error instanceof RequestError)) return {};
  const lost =
    error.status === 401 ||
    (error.status === 403 &&
      (error.code === "forbidden" ||
        error.code === "run_action_not_installed"));
  return lost ? { detail: ACCESS_REFUSED_DETAIL } : {};
}

/**
 * The error result of a call that threw: a starter's refusal or a feature's RequestError as the
 * model can act on it; anything else is logged and answered with `code` alone.
 */
export function refused(
  tool: string,
  error: unknown,
  code = "tool_call_refused",
): ToolResult {
  if (error instanceof StartRefusal)
    return { content: error.message, isError: true };
  if (error instanceof RequestError)
    return {
      content: refusalJson(error),
      isError: true,
      ...accessRefusal(error),
    };
  // Never the error's message: a failed query's names the statement's parameters, which may be a
  // document's body or a private value.
  log.error("A hub tool call failed: {tool}", {
    tool,
    ...errorMetadata(error),
  });
  return { content: code, isError: true };
}
