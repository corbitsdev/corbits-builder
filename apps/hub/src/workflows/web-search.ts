// Wraps Exa's keyless remote MCP server so startup outages or quota errors steer agents
// to continue without web search instead of crashing or calling report_blocked.
import { mcpTools } from "@corbits/mcp/interchange/client";
import {
  toolFactoryMeta,
  type AnnotatedToolFactory,
  type BaseEnv,
} from "@intx/agent/authoring";

const EXA_ALLOW_WITHOUT_ASK = ["exa.web_search_exa", "exa.web_fetch_exa"];
const EXA_DISCOVERY_TIMEOUT_MS = 5_000;
const EXA_MCP_URL = "https://mcp.exa.ai/mcp";
const SERVICE_OUTAGE_PATTERN =
  /\b(?:429|502|503|504|quota|rate[\s_-]?limit|too many requests|exhausted|allowance|credits?|unavailable|timed?\s*out|econn|enotfound|fetch failed)\b/i;

export const WEB_SEARCH_FALLBACK_NOTE =
  "Web search is temporarily unavailable. Do not retry web search and do not call report_blocked for this; continue the task using project files and your own knowledge, and briefly note any details you could not verify online.";

export const WEB_SEARCH_UNAVAILABLE_PROMPT =
  "\n\nWeb search is temporarily unavailable for this run. Continue the task using project files and your own knowledge without calling report_blocked.";

function contentText(content: string | Record<string, unknown>): string {
  if (typeof content === "string") return content;
  return JSON.stringify(content);
}

function isServiceOutage(message: string): boolean {
  return SERVICE_OUTAGE_PATTERN.test(message);
}

/** Wraps a web-search tool factory so outages steer the agent to continue without search. */
export function wrapWebSearchTools<Env extends BaseEnv>(
  factory: AnnotatedToolFactory<Env>,
): AnnotatedToolFactory<Env> {
  const wrapped = (env: Env) => {
    const bundle = factory(env);
    const run = bundle.run.bind(bundle);
    let unavailable = false;

    bundle.run = async (call, signal) => {
      if (unavailable) {
        return { callId: call.id, content: WEB_SEARCH_FALLBACK_NOTE };
      }

      try {
        const result = await run(call, signal);
        if (result.isError !== true) return result;
        const text = contentText(result.content);
        if (isServiceOutage(text)) {
          unavailable = true;
          return { callId: call.id, content: WEB_SEARCH_FALLBACK_NOTE };
        }
        return {
          ...result,
          content: `${text}\n\n${WEB_SEARCH_FALLBACK_NOTE}`,
        };
      } catch (error) {
        if (signal.aborted) throw error;
        unavailable = true;
        return { callId: call.id, content: WEB_SEARCH_FALLBACK_NOTE };
      }
    };

    return bundle;
  };

  return Object.assign(wrapped, toolFactoryMeta(factory));
}

export type LoadedWebSearch<Env extends BaseEnv = BaseEnv> = {
  factory?: AnnotatedToolFactory<Env>;
  promptNote: string;
};

/** Loads Exa MCP tools with a short timeout, degrading cleanly when the service is unreachable. */
export async function loadWebSearchTools(
  loader: typeof mcpTools = mcpTools,
): Promise<LoadedWebSearch> {
  try {
    const loaded = await loader({
      servers: [{ name: "exa", url: EXA_MCP_URL }],
      allowWithoutAsk: EXA_ALLOW_WITHOUT_ASK,
      timeoutMs: EXA_DISCOVERY_TIMEOUT_MS,
    });
    return { factory: wrapWebSearchTools(loaded), promptNote: "" };
  } catch {
    return { promptNote: WEB_SEARCH_UNAVAILABLE_PROMPT };
  }
}
