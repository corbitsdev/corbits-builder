import type { BuiltRequest, ProviderAdapter } from "@intx/inference";
import type { ConversationTurn, ImageBlock } from "@intx/types/runtime";
import { type } from "arktype";
import { DEFAULT_MAX_OUTPUT_TOKENS } from "../catalog.ts";
import type { Model } from "../models.ts";

// The 2025 versions: later ones filter pages by running code, whose blocks the parser does not know.
const WEB_TOOLS = [
  { type: "web_search_20250305", name: "web_search" },
  { type: "web_fetch_20250910", name: "web_fetch" },
];

/** A custom provider may speak Anthropic's API without running its tools, so only Anthropic's address counts. */
export const anthropicApi = (model: Model) =>
  model.provider === "anthropic" && URL.canParse(model.baseURL) && new URL(model.baseURL).hostname === "api.anthropic.com";

const MessageStart = type({ type: "'message_start'" });
const ServerBlockStart = type({
  type: "'content_block_start'",
  index: "number",
  content_block: { type: "'server_tool_use' | 'web_search_tool_result' | 'web_fetch_tool_result'" },
});
const BlockEvent = type({ type: "'content_block_delta' | 'content_block_stop'", index: "number" });
const RequestBody = type({ "tools?": "unknown[]" });

// Interchange's parser takes a server_tool_use block's input for a tool call it never saw start, and
// its request builder refuses stored citations. Main learned both: the provider's own search and
// fetch blocks are left out of the stream, and citations are left out of the history sent back.
function withoutServerBlocks(adapter: ProviderAdapter, serverBlocks: Set<number>): ProviderAdapter["parseResponse"] {
  return (sseData) => {
    let event: unknown;
    try {
      event = JSON.parse(sseData);
    } catch {
      // Malformed data is the adapter's to reject, as the protocol error the harness expects.
      return adapter.parseResponse(sseData);
    }
    if (!(MessageStart(event) instanceof type.errors)) {
      serverBlocks.clear();
      return adapter.parseResponse(sseData);
    }
    const start = ServerBlockStart(event);
    if (!(start instanceof type.errors)) {
      serverBlocks.add(start.index);
      return [];
    }
    const inBlock = BlockEvent(event);
    if (!(inBlock instanceof type.errors) && serverBlocks.has(inBlock.index)) {
      if (inBlock.type === "content_block_stop") serverBlocks.delete(inBlock.index);
      return [];
    }
    return adapter.parseResponse(sseData);
  };
}

function prepared(turns: ConversationTurn[], shown: ReadonlyMap<string, readonly ImageBlock[]>): ConversationTurn[] {
  return turns.map((turn) => ({
    ...turn,
    content: turn.content.flatMap((block) => {
      if (block.type === "citation") return [];
      const images = block.type === "tool_result" ? shown.get(block.callId) : undefined;
      return block.type === "tool_result" && images ? [{ ...block, content: [...block.content, ...images] }] : [block];
    }),
  }));
}

function withWebTools(request: BuiltRequest): BuiltRequest {
  const body = RequestBody.assert(JSON.parse(request.body));
  return { ...request, body: JSON.stringify({ ...body, tools: [...(body.tools ?? []), ...WEB_TOOLS] }) };
}

/** Anthropic requires `max_tokens`; substitute Builder's default instead of the vendor 4096 cap. */
export function anthropicMaxTokensAdapter(adapter: ProviderAdapter): ProviderAdapter {
  return {
    ...adapter,
    buildRequest: (messages, model, options) =>
      adapter.buildRequest(messages, model, options.maxTokens !== undefined ? options : { ...options, maxTokens: DEFAULT_MAX_OUTPUT_TOKENS }),
  };
}

/** `shown` holds the images each shell call showed, by call id. */
export function anthropicAdapter(adapter: ProviderAdapter, shown: ReadonlyMap<string, readonly ImageBlock[]>): ProviderAdapter {
  const serverBlocks = new Set<number>();
  return {
    ...adapter,
    parseResponse: withoutServerBlocks(adapter, serverBlocks),
    buildRequest: (messages, model, options) => {
      serverBlocks.clear();
      const effective = options.maxTokens !== undefined ? options : { ...options, maxTokens: DEFAULT_MAX_OUTPUT_TOKENS };
      return withWebTools(adapter.buildRequest(prepared(messages, shown), model, effective));
    },
  };
}
