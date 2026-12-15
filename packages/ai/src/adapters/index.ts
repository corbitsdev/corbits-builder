import { CODEX_PROVIDER } from "@corbits/codex-provider";
import {
  createInferenceAnthropic,
  type InferenceAnthropicOptions,
} from "@corbits-experimental/core-adapter-inference-anthropic";
import {
  createInferenceOpenai,
  type InferenceOpenaiOptions,
} from "@corbits-experimental/core-adapter-inference-openai";
import {
  callTool,
  createInferenceScripted,
  say,
  type InferenceScripted,
  type InferenceScriptedOptions,
  type ScriptedReply,
  type ScriptedTurn,
} from "@corbits-experimental/core-adapter-inference-scripted";
import {
  createInferenceRouted,
  type Fetch,
  type InferenceDelta,
  type InferenceRoutedOptions,
  type OnDelta,
} from "@corbits-experimental/core-adapter-kit";
import type { Inference } from "@corbits-experimental/core-protocol";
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
  createInferenceAnthropic,
  createInferenceOpenai,
  createInferenceRouted,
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
  type Fetch,
  type GoogleInferenceOptions,
  type InferenceAnthropicOptions,
  type InferenceDelta,
  type InferenceOpenaiOptions,
  type InferenceRoutedOptions,
  type InferenceScripted,
  type InferenceScriptedOptions,
  type OnDelta,
  type OpenaiInferenceOptions,
  type ResponsesInferenceOptions,
  type ScriptedReply,
  type ScriptedTurn,
};

export type AdapterFamily = "openai" | "anthropic" | "xai" | "google";
export type ModelFamily =
  | AdapterFamily
  | "qwen"
  | "deepseek"
  | "kimi"
  | "glm"
  | "llama"
  | "minimax"
  | "amazon";

const RESPONSES_PROVIDERS = new Set([
  CODEX_PROVIDER,
  "openai-responses",
  "openai-compatible-responses",
  "xai",
]);

/** The native provider family for a model, or undefined for custom/third-party endpoints. */
export function adapterFamily(model: Model): AdapterFamily | undefined {
  if (anthropicApi(model)) return "anthropic";
  if (googleApi(model)) return "google";
  if (xaiApi(model)) return "xai";
  if (openaiApi(model)) return "openai";
  return undefined;
}

/** The model family across both native APIs and third-party gateways, or undefined when unknown. */
export function modelFamily(model: Model): ModelFamily | undefined {
  const native = adapterFamily(model);
  if (native !== undefined) return native;
  const profile = resolveModelFamily(model.model);
  if (profile.id === "default") return undefined;
  if (profile.id === "meta") return "llama";
  return profile.id;
}

export type ModelWebCapabilities = {
  webSearch: boolean;
  webFetch: boolean;
};

function effectiveWebProfile(model: Model) {
  const native = adapterFamily(model);
  if (native === undefined) return undefined;
  const profile = resolveModelFamily(model.model);
  return profile.id === "default" ? getModelFamily(native) : profile;
}

/** True when the model's provider runs hosted web search inside the model call. */
export const hasNativeSearch = (model: Model): boolean => {
  const profile = effectiveWebProfile(model);
  return (
    model.capabilities?.webSearch !== false &&
    profile !== undefined &&
    profile.nativeWebSearch
  );
};

/** Effective web search and web fetch capabilities for a model, honoring explicit model overrides. */
export function modelWebCapabilities(model: Model): ModelWebCapabilities {
  const profile = effectiveWebProfile(model);
  return {
    webSearch:
      model.capabilities?.webSearch ?? profile?.nativeWebSearch ?? false,
    webFetch: model.capabilities?.webFetch ?? profile?.nativeWebFetch ?? false,
  };
}

export type ModelInferenceOptions = {
  fetch?: Fetch;
  onDelta?: OnDelta;
};

/** Builds the Core `Inference` port for a single Builder `Model`, honoring its capabilities and `onDelta`. */
export function createModelInference(
  model: Model,
  options: ModelInferenceOptions = {},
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
  return createOpenaiInference(model, options);
}
