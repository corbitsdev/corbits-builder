import { type } from "arktype";
import { hasNativeSearch } from "./adapters/index.ts";
import type { Model } from "./models.ts";
import type { HostTool } from "./tools.ts";

const EXA_MCP_URL = "https://mcp.exa.ai/mcp";
const EXA_TIMEOUT_MS = 15_000;
const DEFAULT_RESULTS = 5;

const McpAnswer = type({
  "result?": { content: type({ type: "string", "text?": "string" }).array(), "isError?": "boolean" },
  "error?": { message: "string" },
});

// Exa's server answers one JSON-RPC message, as plain JSON or as one server-sent event.
function parseMcpAnswer(text: string): typeof McpAnswer.infer | undefined {
  const data = text.trimStart().startsWith("{")
    ? text
    : text
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice("data:".length))
        .join("\n");
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return undefined;
  }
  const answer = McpAnswer(parsed);
  return answer instanceof type.errors ? undefined : answer;
}

async function exaSearch(query: string, results: number): Promise<{ content: string; isError?: boolean }> {
  let body: string;
  try {
    const response = await fetch(EXA_MCP_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      signal: AbortSignal.timeout(EXA_TIMEOUT_MS),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "web_search_exa", arguments: { query, objective: query, numResults: results } },
      }),
    });
    if (!response.ok) return { content: `Web search is unavailable: Exa answered ${String(response.status)}.`, isError: true };
    body = await response.text();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { content: `Web search is unavailable: ${message}`, isError: true };
  }
  const answer = parseMcpAnswer(body);
  if (!answer) return { content: "Web search is unavailable: Exa returned an unreadable response.", isError: true };
  if (answer.error) return { content: `Web search is unavailable: ${answer.error.message}`, isError: true };
  const text = (answer.result?.content ?? []).map((part) => part.text ?? "").join("\n");
  return answer.result?.isError ? { content: `Web search failed: ${text}`, isError: true } : { content: text || "No pages found." };
}

const SEARCH: HostTool = {
  name: "search",
  description:
    "Searches the web and prints the best pages: title, address, date and the passages that answer the query. Use it when your model has no web search of its own. Describe the page you want in words; read a whole page with curl.",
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
    const results = typeof input["results"] === "number" && input["results"] > 0 ? Math.round(input["results"]) : DEFAULT_RESULTS;
    return exaSearch(query, results);
  },
};

/** The commands an agent on this model needs for search: none when its provider searches itself. */
export function searchTools(model: Model): HostTool[] {
  return hasNativeSearch(model) ? [] : [SEARCH];
}
