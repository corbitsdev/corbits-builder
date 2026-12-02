import { createHash } from "node:crypto";
import { createOpenAIResponsesAdapter as createProviderOpenAIResponsesAdapter } from "@corbits/openai-responses";
import type { AdapterFactory } from "@intx/inference";

export function derivePromptCacheKey(
  sourceId: string,
  model: string,
  firstMessage: unknown,
): string | undefined {
  // Runs with no first message would all hash to one key and share a cache shard.
  if (firstMessage === undefined) return undefined;
  const hex = createHash("sha256")
    .update(JSON.stringify([sourceId, model, firstMessage]))
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

// OpenAI treats a function tool without `strict` as strict, which makes every property required, so
// optional fields get invented values. A non-strict tool gives up OpenAI's promise that arguments
// match the schema; every tool checks its own arguments, so a bad call fails and is retried instead.
// With `store: false`, `prompt_cache_key` also keeps multi-turn requests on the same cache shard.
export const createOpenAIResponsesAdapter: AdapterFactory = (
  source,
  quirks,
) => {
  const adapter = createProviderOpenAIResponsesAdapter(source, quirks);
  return {
    ...adapter,
    buildRequest: (messages, model, options) => {
      const request = adapter.buildRequest(messages, model, options);
      const body = JSON.parse(request.body) as Record<string, unknown>;
      if (body["prompt_cache_key"] === undefined) {
        body["prompt_cache_key"] = derivePromptCacheKey(
          source.sourceId,
          model,
          messages[0],
        );
      }
      if (Array.isArray(body["tools"])) {
        body["tools"] = body["tools"].map((tool: Record<string, unknown>) => ({
          ...tool,
          strict: false,
        }));
      }
      return {
        ...request,
        body: JSON.stringify(body),
      };
    },
  };
};
