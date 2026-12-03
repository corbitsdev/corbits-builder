import { createHash } from "node:crypto";
import { createOpenAIResponsesAdapter as createProviderOpenAIResponsesAdapter } from "@corbits/openai-responses";
import type { AdapterFactory } from "@intx/inference";
import type { ConversationTurn } from "@intx/types/runtime";
import { type } from "arktype";
import { withApplyPatch } from "./apply-patch.ts";

const createPatchingAdapter = withApplyPatch(
  createProviderOpenAIResponsesAdapter,
);
const ResponsesBody = type({
  "prompt_cache_key?": "string",
  "tools?": "Record<string, unknown>[]",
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

// OpenAI treats function tools without `strict` as strict, inventing values for optional fields.
export const createOpenAIResponsesAdapter: AdapterFactory = (
  source,
  quirks,
) => {
  const adapter = createPatchingAdapter(source, quirks);
  return {
    ...adapter,
    buildRequest: (messages, model, options) => {
      const request = adapter.buildRequest(messages, model, options);
      const body = ResponsesBody.assert(JSON.parse(request.body));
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
