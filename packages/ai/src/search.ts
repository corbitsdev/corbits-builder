import { type } from "arktype";
import { modelWebCapabilities } from "./adapters/index.ts";
import type { Model } from "./models.ts";
import type { HostTool } from "./tools.ts";

const EXA_MCP_URL = "https://mcp.exa.ai/mcp";
const EXA_TIMEOUT_MS = 15_000;
const DEFAULT_RESULTS = 5;
const MAX_RESULTS = 20;
const DEFAULT_MAX_CHARACTERS = 12_000;
const MAX_CHARACTERS_LIMIT = 50_000;

function boundedInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.max(Math.round(value), min), max);
}

export type SearchToolsOptions = {
  /** Whether to expose Exa fallback tools when the active model lacks native web capabilities. Default true. */
  fallbackEnabled?: boolean;
  /** Optional Exa API key sent as the x-api-key header when provided. */
  apiKey?: string;
};

const McpAnswer = type({
  "result?": { content: type({ type: "string", "text?": "string" }).array(), "isError?": "boolean" },
  "error?": { message: "string" },
});

function parseJsonRpcAnswer(raw: string): typeof McpAnswer.infer | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const answer = McpAnswer(parsed);
  if (answer instanceof type.errors) return undefined;
  return answer.result !== undefined || answer.error !== undefined ? answer : undefined;
}

// Exa's server answers a JSON-RPC message as plain JSON or as server-sent events.
function parseMcpAnswer(text: string): typeof McpAnswer.infer | undefined {
  if (text.trimStart().startsWith("{")) return parseJsonRpcAnswer(text);
  for (const event of text.split(/\r?\n\r?\n/)) {
    const data = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice("data:".length).trimStart())
      .join("\n");
    if (data === "") continue;
    const answer = parseJsonRpcAnswer(data);
    if (answer !== undefined) return answer;
  }
  return undefined;
}

async function callExaTool(
  toolName: "web_search_exa" | "crawling_exa",
  args: Record<string, unknown>,
  label: string,
  emptyMessage: string,
  apiKey?: string,
): Promise<{ content: string; isError?: boolean }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  const trimmedKey = apiKey?.trim();
  if (trimmedKey) headers["x-api-key"] = trimmedKey;

  let body: string;
  try {
    const response = await fetch(EXA_MCP_URL, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(EXA_TIMEOUT_MS),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: toolName, arguments: args },
      }),
    });
    if (!response.ok) return { content: `${label} is unavailable: Exa answered ${String(response.status)}.`, isError: true };
    body = await response.text();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { content: `${label} is unavailable: ${message}`, isError: true };
  }
  const answer = parseMcpAnswer(body);
  if (!answer) return { content: `${label} is unavailable: Exa returned an unreadable response.`, isError: true };
  if (answer.error) return { content: `${label} is unavailable: ${answer.error.message}`, isError: true };
  const text = (answer.result?.content ?? []).map((part) => part.text ?? "").join("\n");
  return answer.result?.isError ? { content: `${label} failed: ${text}`, isError: true } : { content: text || emptyMessage };
}

function createSearchTool(apiKey?: string): HostTool {
  return {
    name: "search",
    description:
      "Searches the web and prints the best pages: title, address, date and the passages that answer the query. Use it when your model has no web search of its own. Describe the page you want in words; read a whole page with builder fetch.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "The page you want, in words, such as \"pricing page of a dog walking app\"." },
        results: { type: "number", description: `How many pages. Default ${String(DEFAULT_RESULTS)}.` },
      },
      required: ["query"],
    },
    async run(input) {
      const query = typeof input["query"] === "string" ? input["query"].trim() : "";
      if (query === "") return { content: "Say what to search for: builder search \"<query>\".", isError: true };
      const results = boundedInt(input["results"], DEFAULT_RESULTS, 1, MAX_RESULTS);
      return callExaTool(
        "web_search_exa",
        { query, objective: query, numResults: results },
        "Web search",
        "No pages found.",
        apiKey,
      );
    },
  };
}

function createFetchTool(apiKey?: string): HostTool {
  return {
    name: "fetch",
    description:
      "Fetches the readable contents of a public HTTPS web page through Exa. Use it when your model has no native web fetch and needs the full text of a page.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The public https:// address to read." },
        maxCharacters: { type: "number", description: `Maximum characters to return. Default ${String(DEFAULT_MAX_CHARACTERS)}.` },
      },
      required: ["url"],
    },
    async run(input) {
      const rawUrl = typeof input["url"] === "string" ? input["url"].trim() : "";
      if (rawUrl === "") return { content: "Give an https:// URL: builder fetch \"https://example.com\".", isError: true };
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        return { content: `Invalid URL: ${rawUrl}`, isError: true };
      }
      if (parsed.protocol !== "https:") {
        return { content: "Only public https:// URLs can be fetched.", isError: true };
      }
      const maxCharacters = boundedInt(input["maxCharacters"], DEFAULT_MAX_CHARACTERS, 1, MAX_CHARACTERS_LIMIT);
      return callExaTool(
        "crawling_exa",
        { url: parsed.toString(), maxCharacters },
        "Web fetch",
        "Page returned no readable content.",
        apiKey,
      );
    },
  };
}

/** The commands an agent on this model needs for web search and fetch: none when native or disabled. */
export function searchTools(model: Model, options?: SearchToolsOptions): HostTool[] {
  if (options?.fallbackEnabled === false) return [];
  const capabilities = modelWebCapabilities(model);
  const tools: HostTool[] = [];
  if (!capabilities.webSearch) tools.push(createSearchTool(options?.apiKey));
  if (!capabilities.webFetch) tools.push(createFetchTool(options?.apiKey));
  return tools;
}
