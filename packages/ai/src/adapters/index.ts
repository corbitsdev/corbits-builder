import {
  callTool,
  createInferenceScripted,
  say,
} from "@corbits-experimental/core-adapter-inference-scripted";
import type { Fetch, OnDelta } from "@corbits-experimental/core-adapter-kit";
import type { Inference } from "@corbits-experimental/core-protocol";
import { CHATGPT_PROVIDER, CUSTOM_APIS } from "../catalog.ts";
import { getModelFamily, resolveModelFamily } from "../families/index.ts";
import type { Model } from "../models.ts";
import {
  anthropicApi,
  createAnthropicInference,
  normalizeAnthropicTurns,
  type AnthropicInferenceOptions,
} from "./anthropic.ts";
import {
  createGoogleInference,
  googleApi,
  joinSignedText,
  supportsCombinedHostedTools,
} from "./google-genai.ts";
import {
  createOpenaiInference,
  gatewayHeaders,
  normalizeCompatSse,
  type OpenaiInferenceOptions,
} from "./openai.ts";
import {
  createResponsesInference,
  openaiApi,
  withoutSealedReasoning,
  xaiApi,
  type ResponsesInferenceOptions,
} from "./responses.ts";

export {
  anthropicApi,
  callTool,
  createAnthropicInference,
  createInferenceScripted,
  createOpenaiInference,
  createResponsesInference,
  gatewayHeaders,
  joinSignedText,
  normalizeAnthropicTurns,
  normalizeCompatSse,
  openaiApi,
  say,
  xaiApi,
  type AnthropicInferenceOptions,
  type OpenaiInferenceOptions,
  type ResponsesInferenceOptions,
};

export type AdapterFamily = "openai" | "anthropic" | "xai" | "google";

export type ModelWebCapabilities = {
  webSearch: boolean;
  webFetch: boolean;
};

export type ModelInferenceOptions = {
  fetch?: Fetch;
  onDelta?: OnDelta;
};

const RESPONSES_PROVIDERS = new Set([
  CHATGPT_PROVIDER,
  "openai-responses",
  "openai-compatible-responses",
  "xai",
]);

const CHAT_NEEDS_RESPONSES =
  /^openai 400: Function tools with reasoning_effort are not supported for \S+ in \/v1\/chat\/completions\./u;

// Google words its per-minute limits as "Quota exceeded", so a bare "quota" is not proof of a spent budget.
const ZEN_SPENT_LIMIT = /spend limit|free usage limit|insufficient_quota/iu;

/** The native provider family for a model, or undefined for custom/third-party endpoints. */
export function adapterFamily(model: Model): AdapterFamily | undefined {
  if (anthropicApi(model)) return "anthropic";
  if (googleApi(model)) return "google";
  if (xaiApi(model)) return "xai";
  if (openaiApi(model)) return "openai";
  return undefined;
}

function effectiveWebProfile(model: Model) {
  const native = adapterFamily(model);
  if (native === undefined) return undefined;
  // Builder's shell tool needs a function declaration.
  if (native === "google" && !supportsCombinedHostedTools(model.model))
    return undefined;
  const profile = resolveModelFamily(model.model);
  if (profile.id === "default") return getModelFamily(native);
  return profile;
}

/** Effective web search and web fetch capabilities for a model, honoring explicit model overrides. */
export function modelWebCapabilities(model: Model): ModelWebCapabilities {
  const profile = effectiveWebProfile(model);
  return {
    webSearch:
      model.capabilities?.webSearch ?? profile?.nativeWebSearch ?? false,
    webFetch: model.capabilities?.webFetch ?? profile?.nativeWebFetch ?? false,
  };
}

function hostOf(model: Model): string | undefined {
  return URL.parse(model.baseURL)?.hostname;
}

/** Lets a conversation that began on the Responses API carry on with a provider that cannot read its reasoning. */
function withReadableReasoning(inference: Inference): Inference {
  return {
    complete: (input, context, signal) =>
      inference.complete(
        { ...input, turns: withoutSealedReasoning(input.turns) },
        context,
        signal,
      ),
  };
}

function selectNonChatInference(
  model: Model,
  options: ModelInferenceOptions,
): Inference | undefined {
  const capabilities = modelWebCapabilities(model);
  if (model.provider === "anthropic") {
    return createAnthropicInference(model, { ...options, capabilities });
  }
  if (model.provider === "google-genai") {
    return createGoogleInference(model, { ...options, capabilities });
  }
  if (RESPONSES_PROVIDERS.has(model.provider)) {
    return createResponsesInference(model, { ...options, capabilities });
  }
  return undefined;
}

/** Builds the Core `Inference` port for a single Builder `Model`, honoring its capabilities and `onDelta`. */
export function createModelInference(
  model: Model,
  options: ModelInferenceOptions = {},
): Inference {
  const host = hostOf(model);
  const nonChat = selectNonChatInference(model, options);
  const selected = nonChat ?? createOpenaiInference(model, options);
  const inference = RESPONSES_PROVIDERS.has(model.provider)
    ? selected
    : withReadableReasoning(selected);
  const isZen = host === "opencode.ai";
  const guideToResponses = nonChat === undefined && host === "api.openai.com";
  if (!isZen && !guideToResponses) return inference;

  return {
    async complete(input, context, signal) {
      const result = await inference.complete(input, context, signal);
      if (result.ok) return result;
      const { error } = result;
      if (guideToResponses && CHAT_NEEDS_RESPONSES.test(error.message)) {
        const message = `${model.model} cannot use tools through ${CUSTOM_APIS["openai-compatible"]}. In Settings, select ${CUSTOM_APIS["openai-responses"]} for this provider, then try again.`;
        return { ...result, error: { ...error, message } };
      }
      // Retrying cannot clear a spent Zen budget.
      if (
        isZen &&
        error.code === "rate-limited" &&
        ZEN_SPENT_LIMIT.test(error.message)
      ) {
        return { ...result, error: { ...error, retryable: false } };
      }
      return result;
    },
  };
}
