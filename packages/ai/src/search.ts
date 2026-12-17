import type { Fetch } from "@corbits-experimental/core-adapter-kit";
import { createToolsMcp } from "@corbits-experimental/core-adapter-tools-mcp";
import {
  bytesReader,
  createBlobsMemory,
  type PortContext,
  type ResultContent,
  type Tools,
} from "@corbits-experimental/core-protocol";
import { modelWebCapabilities } from "./adapters/index.ts";
import type { Model } from "./models.ts";
import type { HostTool } from "./tools.ts";

export const EXA_MCP_URL = "https://mcp.exa.ai/mcp";
const EXA_TIMEOUT_MS = 15_000;
const DEFAULT_RESULTS = 5;
const MAX_RESULTS = 20;
const DEFAULT_MAX_CHARACTERS = 12_000;
const MAX_CHARACTERS_LIMIT = 50_000;

function boundedInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
    return fallback;
  return Math.min(Math.max(Math.round(value), min), max);
}

export type SearchToolsOptions = {
  /** Whether to expose Exa fallback tools when the active model lacks native web capabilities. Default true. */
  fallbackEnabled?: boolean;
  /** Optional Exa API key sent as the x-api-key header when provided. */
  apiKey?: string;
  /** Optional custom fetch implementation for MCP HTTP transport. */
  fetch?: Fetch;
};

/** Creates a Core MCP `Tools` port connected to Exa's hosted MCP server. */
export function createExaMcpTools(
  options: Pick<SearchToolsOptions, "apiKey" | "fetch"> = {},
): Tools & AsyncDisposable {
  const trimmedKey = options.apiKey?.trim();
  return createToolsMcp({
    servers: {
      exa: {
        url: EXA_MCP_URL,
        ...(trimmedKey ? { headers: { "x-api-key": trimmedKey } } : {}),
      },
    },
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
}

function resultContentText(content: ResultContent): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n");
  }
  return JSON.stringify(content);
}

function searchContext(callId: string): PortContext {
  return {
    runId: "builder-search",
    intentId: callId,
    directorRef: "builder/search",
    bytes: bytesReader(createBlobsMemory(), "builder-search"),
  };
}

async function callExaTool(
  toolName: "web_search_exa" | "web_fetch_exa",
  args: Record<string, unknown>,
  label: string,
  emptyMessage: string,
  options?: Pick<SearchToolsOptions, "apiKey" | "fetch">,
): Promise<{ content: string; isError?: boolean }> {
  const mcp = createExaMcpTools(options);
  const callId = `exa-${crypto.randomUUID()}`;
  try {
    const result = await mcp.run(
      { call: { id: callId, name: toolName, arguments: args }, grants: [] },
      searchContext(callId),
      AbortSignal.timeout(EXA_TIMEOUT_MS),
    );
    if (!result.ok) {
      return {
        content: `${label} is unavailable: ${result.error.message}`,
        isError: true,
      };
    }
    const toolResult = result.output.result;
    const text = resultContentText(toolResult.content);
    if (toolResult.isError) {
      return { content: `${label} failed: ${text}`, isError: true };
    }
    return { content: text || emptyMessage };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { content: `${label} is unavailable: ${message}`, isError: true };
  } finally {
    try {
      await mcp[Symbol.asyncDispose]();
    } catch {
      // Ignore cleanup errors on transient MCP sessions.
    }
  }
}

function createSearchTool(
  options?: Pick<SearchToolsOptions, "apiKey" | "fetch">,
): HostTool {
  return {
    name: "search",
    description:
      "Searches the web and prints the best pages: title, address, date and the passages that answer the query. Use it when your model has no web search of its own. Describe the page you want in words; read a whole page with builder fetch.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            'The page you want, in words, such as "pricing page of a dog walking app".',
        },
        results: {
          type: "number",
          description: `How many pages. Default ${String(DEFAULT_RESULTS)}.`,
        },
      },
      required: ["query"],
    },
    async run(input) {
      const query =
        typeof input["query"] === "string" ? input["query"].trim() : "";
      if (query === "")
        return {
          content: 'Say what to search for: builder search "<query>".',
          isError: true,
        };
      const results = boundedInt(
        input["results"],
        DEFAULT_RESULTS,
        1,
        MAX_RESULTS,
      );
      return callExaTool(
        "web_search_exa",
        { query, objective: query, numResults: results },
        "Web search",
        "No pages found.",
        options,
      );
    },
  };
}

function createFetchTool(
  options?: Pick<SearchToolsOptions, "apiKey" | "fetch">,
): HostTool {
  return {
    name: "fetch",
    description:
      "Fetches the readable contents of a public HTTPS web page through Exa. Use it when your model has no native web fetch and needs the full text of a page.",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "The public https:// address to read.",
        },
        maxCharacters: {
          type: "number",
          description: `Maximum characters to return. Default ${String(DEFAULT_MAX_CHARACTERS)}.`,
        },
      },
      required: ["url"],
    },
    async run(input) {
      const rawUrl =
        typeof input["url"] === "string" ? input["url"].trim() : "";
      if (rawUrl === "")
        return {
          content: 'Give an https:// URL: builder fetch "https://example.com".',
          isError: true,
        };
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        return { content: `Invalid URL: ${rawUrl}`, isError: true };
      }
      if (parsed.protocol !== "https:") {
        return {
          content: "Only public https:// URLs can be fetched.",
          isError: true,
        };
      }
      const maxCharacters = boundedInt(
        input["maxCharacters"],
        DEFAULT_MAX_CHARACTERS,
        1,
        MAX_CHARACTERS_LIMIT,
      );
      return callExaTool(
        "web_fetch_exa",
        { urls: [parsed.toString()], maxCharacters },
        "Web fetch",
        "Page returned no readable content.",
        options,
      );
    },
  };
}

/** The commands an agent on this model needs for web search and fetch: none when native or disabled. */
export function searchTools(
  model: Model,
  options?: SearchToolsOptions,
): HostTool[] {
  if (options?.fallbackEnabled === false) return [];
  const capabilities = modelWebCapabilities(model);
  const tools: HostTool[] = [];
  if (!capabilities.webSearch) tools.push(createSearchTool(options));
  if (!capabilities.webFetch) tools.push(createFetchTool(options));
  return tools;
}
