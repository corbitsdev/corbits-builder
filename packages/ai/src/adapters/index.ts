import { CODEX_PROVIDER } from "@corbits/codex-provider";
import {
  callTool,
  createInferenceScripted,
  say,
} from "@corbits-experimental/core-adapter-inference-scripted";
import type { Fetch, OnDelta } from "@corbits-experimental/core-adapter-kit";
import type { Inference } from "@corbits-experimental/core-protocol";
import { CUSTOM_APIS } from "../catalog.ts";
import { getModelFamily, resolveModelFamily } from "../families/index.ts";
import type { Model } from "../models.ts";
import {
  anthropicApi,
  createAnthropicInference,
  normalizeAnthropicTurns,
  type AnthropicInferenceOptions,
} from "./anthropic.ts";
import {
  buildGoogleBody,
  createGoogleInference,
  googleApi,
  type GoogleInferenceOptions,
} from "./google.ts";
import {
  createOpenaiInference,
  gatewayHeaders,
  normalizeCompatSse,
  type OpenaiInferenceOptions,
} from "./openai.ts";
import {
  buildResponsesBody,
  createResponsesInference,
  openaiApi,
  xaiApi,
  type ResponsesInferenceOptions,
} from "./responses.ts";

export {
  anthropicApi,
  buildGoogleBody,
  buildResponsesBody,
  callTool,
  createAnthropicInference,
  createGoogleInference,
  createInferenceScripted,
  createOpenaiInference,
  createResponsesInference,
  gatewayHeaders,
  googleApi,
  normalizeAnthropicTurns,
  normalizeCompatSse,
  openaiApi,
  say,
  xaiApi,
  type AnthropicInferenceOptions,
  type GoogleInferenceOptions,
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
  CODEX_PROVIDER,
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
  const profile = resolveModelFamily(model.model);
  return profile.id === "default" ? getModelFamily(native) : profile;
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

function withResponsesGuidance(model: Model, inference: Inference): Inference {
  return {
    async complete(input, context, signal) {
      const result = await inference.complete(input, context, signal);
      if (result.ok || !CHAT_NEEDS_RESPONSES.test(result.error.message))
        return result;
      const message = `${model.model} cannot use tools through ${CUSTOM_APIS["openai-compatible"]}. In Settings, select ${CUSTOM_APIS["openai-responses"]} for this provider, then try again.`;
      return { ...result, error: { ...result.error, message } };
    },
  };
}

function selectProviderInference(
  model: Model,
  options: ModelInferenceOptions,
): Inference {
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
  const chat = createOpenaiInference(model, options);
  return URL.canParse(model.baseURL) &&
    new URL(model.baseURL).hostname === "api.openai.com"
    ? withResponsesGuidance(model, chat)
    : chat;
}

/** Builds the Core `Inference` port for a single Builder `Model`, honoring its capabilities and `onDelta`. */
export function createModelInference(
  model: Model,
  options: ModelInferenceOptions = {},
): Inference {
  const inference = selectProviderInference(model, options);
  const isZen =
    URL.canParse(model.baseURL) &&
    new URL(model.baseURL).hostname === "opencode.ai";
  if (!isZen) return inference;
  // Zen reports an exhausted spend or free-usage limit as HTTP 429, which retrying cannot clear.
  return {
    async complete(input, context, signal) {
      const result = await inference.complete(input, context, signal);
      if (
        result.ok ||
        result.error.code !== "rate-limited" ||
        !ZEN_SPENT_LIMIT.test(result.error.message)
      ) {
        return result;
      }
      return { ok: false, error: { ...result.error, retryable: false } };
    },
  };
}
