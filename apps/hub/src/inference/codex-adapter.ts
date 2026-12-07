import {
  CODEX_SESSION_ID_OPTION,
  createCodexResponsesAdapter as createProviderCodexResponsesAdapter,
  withCodexContentTypeRepair,
} from "@corbits/codex-provider";
import type { AdapterFactory } from "@intx/inference";
import type { ConversationTurn } from "@intx/types/runtime";
import { type } from "arktype";
import { withCodeMode } from "./code-mode.ts";
import {
  derivePromptCacheKey,
  withImageToolOutputs,
} from "./openai-responses.ts";

const NonEmptyString = type("string > 0");
const CodexBody = type({ "[string]": "unknown" });

function resolveSessionId(
  existing: unknown,
  sourceId: string,
  model: string,
  firstMessage: ConversationTurn | undefined,
): string | undefined {
  if (NonEmptyString.allows(existing)) return existing;
  return derivePromptCacheKey(sourceId, model, firstMessage);
}

// `@corbits/codex-provider` hardcodes `parallel_tool_calls: false` and leaves cache keys unset.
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
      let nextOptions = options;
      if (sessionId !== undefined) {
        nextOptions = {
          ...options,
          providerOptions: {
            ...options.providerOptions,
            [CODEX_SESSION_ID_OPTION]: sessionId,
          },
        };
      }
      const request = adapter.buildRequest(messages, model, nextOptions);
      const body = withImageToolOutputs(
        CodexBody.assert(JSON.parse(request.body)),
        messages,
      );
      return {
        ...request,
        body: JSON.stringify({ ...body, parallel_tool_calls: true }),
      };
    },
  };
};

export const createCodexResponsesAdapter = withCodeMode(
  createParallelCodexAdapter,
);

// Codex omits Content-Type on some response streams; install the repair on global fetch before sidecar init.
globalThis.fetch = Object.assign(withCodexContentTypeRepair(globalThis.fetch), {
  preconnect: globalThis.fetch.preconnect,
});
