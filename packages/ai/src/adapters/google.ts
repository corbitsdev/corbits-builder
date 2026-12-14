import type { BuiltRequest, ProviderAdapter } from "@intx/inference";
import type { ContentBlock, ConversationTurn, ImageBlock } from "@intx/types/runtime";
import { type } from "arktype";
import type { Model } from "../models.ts";

const WEB_TOOLS = [{ googleSearch: {} }, { urlContext: {} }] as const;

/** A custom provider may speak Google's API without running Google's tools, so only Google's address counts. */
export const googleApi = (model: Model): boolean =>
  model.provider === "google-genai" &&
  URL.canParse(model.baseURL) &&
  new URL(model.baseURL).hostname === "generativelanguage.googleapis.com";

const RequestBody = type({ "tools?": "unknown[]" });
const GroundingSegment = type({ "startIndex?": "number", endIndex: "number", text: "string" });
const GroundingSupport = type({ segment: GroundingSegment, groundingChunkIndices: "number[]" });
const CandidateWithGrounding = type({
  "groundingMetadata?": { "groundingSupports?": GroundingSupport.array() },
});
const GeminiStreamChunk = type({ "candidates?": CandidateWithGrounding.array() });

function hasToolKey(tools: readonly unknown[], key: string): boolean {
  return tools.some((entry) => typeof entry === "object" && entry !== null && key in entry);
}

// Interchange's Google GenAI request builder refuses stored citations and requires every
// tool_result to contain a single text block. Strip citations from history and attach any
// images shown by a shell call as sibling ImageBlocks on the same user turn so Interchange
// marshals them into inlineData/fileData parts alongside the functionResponse.
function prepared(turns: ConversationTurn[], shown: ReadonlyMap<string, readonly ImageBlock[]>): ConversationTurn[] {
  return turns.map((turn) => ({
    ...turn,
    content: turn.content.flatMap<ContentBlock>((block) => {
      if (block.type === "citation") return [];
      if (block.type !== "tool_result") return [block];
      const images = shown.get(block.callId);
      return images && images.length > 0 ? [block, ...images] : [block];
    }),
  }));
}

function withWebTools(request: BuiltRequest): BuiltRequest {
  const body = RequestBody.assert(JSON.parse(request.body));
  const tools = body.tools ?? [];
  const additions = WEB_TOOLS.filter((tool) => {
    const key = Object.keys(tool)[0];
    return key !== undefined && !hasToolKey(tools, key);
  });
  if (additions.length === 0) return request;
  return { ...request, body: JSON.stringify({ ...body, tools: [...tools, ...additions] }) };
}

// Proto3 JSON omits integer fields whose value is 0, so a grounding support anchored at the
// start of a text block arrives without `segment.startIndex`. Fill that explicit 0 default
// before handing the frame to Interchange's strict schema validator; malformed JSON passes
// straight through so ProtocolMismatchError still fires.
function withNormalizedGrounding(adapter: ProviderAdapter): ProviderAdapter["parseResponse"] {
  return (sseData: string) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(sseData);
    } catch {
      return adapter.parseResponse(sseData);
    }
    const chunk = GeminiStreamChunk(parsed);
    if (chunk instanceof type.errors || !chunk.candidates) return adapter.parseResponse(sseData);
    let patched = false;
    for (const candidate of chunk.candidates) {
      const supports = candidate.groundingMetadata?.groundingSupports;
      if (!supports) continue;
      for (const support of supports) {
        if (support.segment.startIndex === undefined) {
          support.segment.startIndex = 0;
          patched = true;
        }
      }
    }
    return adapter.parseResponse(patched ? JSON.stringify(parsed) : sseData);
  };
}

/** `shown` holds the images each shell call showed, by call id. */
export function googleAdapter(adapter: ProviderAdapter, shown: ReadonlyMap<string, readonly ImageBlock[]>): ProviderAdapter {
  return {
    ...adapter,
    parseResponse: withNormalizedGrounding(adapter),
    buildRequest: (messages, model, options) => withWebTools(adapter.buildRequest(prepared(messages, shown), model, options)),
  };
}
