import { createHash } from "node:crypto";
import { createOpenAIResponsesAdapter as createProviderOpenAIResponsesAdapter } from "@corbits/openai-responses";
import type { AdapterFactory } from "@intx/inference";
import type { ConversationTurn } from "@intx/types/runtime";
import { type } from "arktype";

const ResponsesBody = type({
  "prompt_cache_key?": "string",
  "tools?": "Record<string, unknown>[]",
  "[string]": "unknown",
});

const FunctionCallOutputItem = type({
  type: "'function_call_output'",
  call_id: "string",
  "[string]": "unknown",
});

export function derivePromptCacheKey(
  sourceId: string,
  model: string,
  firstMessage: ConversationTurn | undefined,
): string | undefined {
  if (firstMessage === undefined) return undefined;
  const hex = createHash("sha256")
    .update(JSON.stringify([sourceId, model, firstMessage]))
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function imageToolOutputs(
  messages: readonly ConversationTurn[],
): Map<string, readonly Record<string, unknown>[]> {
  const byCallId = new Map<string, readonly Record<string, unknown>[]>();
  for (const turn of messages) {
    for (const block of turn.content) {
      if (block.type !== "tool_result") continue;
      const hasImage = block.content.some(
        (part) => part.type === "image" && part.source.kind === "base64",
      );
      if (!hasImage) continue;
      const parts = block.content.map((part) => {
        if (part.type === "text")
          return { type: "input_text", text: part.text };
        if (part.type === "image" && part.source.kind === "base64") {
          return {
            type: "input_image",
            image_url: `data:${part.source.mimeType};base64,${part.source.data}`,
          };
        }
        return { type: "input_text", text: "" };
      });
      byCallId.set(block.callId, parts);
    }
  }
  return byCallId;
}

// Responses providers flatten tool_result image blocks to text; restore native input_image parts.
export function withImageToolOutputs<T extends Record<string, unknown>>(
  body: T,
  messages: readonly ConversationTurn[],
): T {
  const outputs = imageToolOutputs(messages);
  if (outputs.size === 0 || !Array.isArray(body["input"])) return body;
  const input = body["input"].map((item: unknown) => {
    if (!FunctionCallOutputItem.allows(item)) return item;
    const rich = outputs.get(item.call_id);
    if (rich === undefined) return item;
    return { ...item, output: rich };
  });
  return { ...body, input };
}

// OpenAI treats function tools without `strict` as strict, inventing values for optional fields.
export const createOpenAIResponsesAdapter: AdapterFactory = (
  source,
  quirks,
) => {
  const adapter = createProviderOpenAIResponsesAdapter(source, quirks);
  return {
    ...adapter,
    buildRequest: (messages, model, options) => {
      const request = adapter.buildRequest(messages, model, options);
      const body = withImageToolOutputs(
        ResponsesBody.assert(JSON.parse(request.body)),
        messages,
      );
      if (body.prompt_cache_key === undefined) {
        const key = derivePromptCacheKey(source.sourceId, model, messages[0]);
        if (key !== undefined) body.prompt_cache_key = key;
      }
      if (body.tools !== undefined) {
        body.tools = body.tools.map((tool) => ({ ...tool, strict: false }));
      }
      return { ...request, body: JSON.stringify(body) };
    },
  };
};
