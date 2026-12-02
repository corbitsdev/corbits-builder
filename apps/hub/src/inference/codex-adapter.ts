import {
  CODEX_SESSION_ID_OPTION,
  createCodexResponsesAdapter as createProviderCodexResponsesAdapter,
  withCodexContentTypeRepair,
} from "@corbits/codex-provider";
import type { AdapterFactory } from "@intx/inference";
import { withCodeMode } from "./code-mode.ts";
import { derivePromptCacheKey } from "./openai-responses.ts";

function resolveSessionId(
  existing: unknown,
  sourceId: string,
  model: string,
  firstMessage: unknown,
): string | undefined {
  if (typeof existing === "string" && existing.length > 0) return existing;
  return derivePromptCacheKey(sourceId, model, firstMessage);
}

// `@corbits/codex-provider` hardcodes `parallel_tool_calls: false`, which
// forces the model to serialize independent tool calls across turns.
// It also leaves `prompt_cache_key` and `session_id` unset unless the caller
// provides `codexSessionId`, causing Codex prompt-cache misses across turns.
const createParallelCodexAdapter: AdapterFactory = (source, quirks) => {
  const adapter = createProviderCodexResponsesAdapter(source, quirks);
  return {
    ...adapter,
    buildRequest: (messages, model, options) => {
      const sessionId = resolveSessionId(
        options.providerOptions?.[CODEX_SESSION_ID_OPTION],
        source.sourceId,
        model,
        messages[0],
      );
      const request = adapter.buildRequest(
        messages,
        model,
        sessionId === undefined
          ? options
          : {
              ...options,
              providerOptions: {
                ...options.providerOptions,
                [CODEX_SESSION_ID_OPTION]: sessionId,
              },
            },
      );
      const body = JSON.parse(request.body) as Record<string, unknown>;
      return {
        ...request,
        body: JSON.stringify({
          ...body,
          parallel_tool_calls: true,
        }),
      };
    },
  };
};

export const createCodexResponsesAdapter = withCodeMode(
  createParallelCodexAdapter,
);

// The Codex backend omits Content-Type on some response streams, and the inference harness rejects a response
// without one. A sidecar builds its harness on the global fetch after importing this adapter, so the repair is
// installed there; it only touches successful Codex responses that arrive without a Content-Type.
globalThis.fetch = Object.assign(withCodexContentTypeRepair(globalThis.fetch), {
  preconnect: globalThis.fetch.preconnect,
});
