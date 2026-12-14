import { CODEX_PROVIDER } from "@corbits/codex-provider";
import type { ProviderAdapter } from "@intx/inference";
import type { ImageBlock } from "@intx/types/runtime";
import type { Model } from "../models.ts";
import { anthropicAdapter, anthropicApi, anthropicMaxTokensAdapter } from "./anthropic.ts";
import { googleAdapter, googleApi } from "./google.ts";
import { openaiAdapter, openaiApi, openaiCompatibleAdapter } from "./openai.ts";
import { xaiAdapter, xaiApi } from "./xai.ts";

export { anthropicAdapter, anthropicApi, anthropicMaxTokensAdapter } from "./anthropic.ts";
export { googleAdapter, googleApi } from "./google.ts";
export { gatewayHeaders, normalizeCompatSse, openaiAdapter, openaiApi, openaiCompatibleAdapter } from "./openai.ts";
export { xaiAdapter, xaiApi } from "./xai.ts";

export type AdapterFamily = "openai" | "anthropic" | "xai" | "google";
export type ModelFamily = AdapterFamily | "qwen" | "deepseek" | "kimi" | "glm" | "llama";

const QWEN_MODEL_PATTERN = /(^|[/:_-])(qwen|qwq)/i;
const DEEPSEEK_MODEL_PATTERN = /(^|[/:_-])deepseek/i;
const KIMI_MODEL_PATTERN = /(^|[/:_-])(kimi|moonshot)/i;
const GLM_MODEL_PATTERN = /(^|[/:_-])(glm|chatglm)/i;
const LLAMA_MODEL_PATTERN = /(^|[/:_-])(meta-llama|llama)/i;
const ANTHROPIC_MODEL_PATTERN = /(^|[/:_-])(claude|anthropic)/i;
const GOOGLE_MODEL_PATTERN = /(^|[/:_-])gemini/i;
const XAI_MODEL_PATTERN = /(^|[/:_-])(grok|x-ai\/)/i;
const OPENAI_MODEL_PATTERN = /(^|[/:_-])(gpt|chatgpt|openai\/)|(^(o1|o3|o4)([/:_.-]|$))|([/:_-](o1|o3|o4)([/:_.-]|$))/i;

const OPENAI_COMPAT_PROVIDERS = new Set([
  "openai-compatible",
  "openai",
  "openai-responses",
  "openai-compatible-responses",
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
  const id = model.model.trim();
  if (QWEN_MODEL_PATTERN.test(id)) return "qwen";
  if (DEEPSEEK_MODEL_PATTERN.test(id)) return "deepseek";
  if (KIMI_MODEL_PATTERN.test(id)) return "kimi";
  if (GLM_MODEL_PATTERN.test(id)) return "glm";
  if (LLAMA_MODEL_PATTERN.test(id)) return "llama";
  if (ANTHROPIC_MODEL_PATTERN.test(id)) return "anthropic";
  if (GOOGLE_MODEL_PATTERN.test(id)) return "google";
  if (XAI_MODEL_PATTERN.test(id)) return "xai";
  if (OPENAI_MODEL_PATTERN.test(id)) return "openai";
  return undefined;
}

export type ModelWebCapabilities = {
  webSearch: boolean;
  webFetch: boolean;
};

/** True when the model's provider runs hosted web search inside the model call. */
export const hasNativeSearch = (model: Model): boolean =>
  model.capabilities?.webSearch !== false && adapterFamily(model) !== undefined;

/** Effective web search and web fetch capabilities for a model, honoring explicit model overrides. */
export function modelWebCapabilities(model: Model): ModelWebCapabilities {
  const native = adapterFamily(model) !== undefined;
  return {
    webSearch: model.capabilities?.webSearch ?? native,
    webFetch: model.capabilities?.webFetch ?? native,
  };
}

/**
 * Wraps Interchange's adapter with provider-native web tools and image reading for tool results.
 * Returns undefined for endpoints whose adapter should be used as is.
 */
export function nativeAdapter(
  model: Model,
  shown: ReadonlyMap<string, readonly ImageBlock[]>,
): ((adapter: ProviderAdapter) => ProviderAdapter) | undefined {
  const family = adapterFamily(model);
  if (family === undefined) return undefined;
  switch (family) {
    case "anthropic":
      return (adapter) => anthropicAdapter(adapter, shown);
    case "google":
      return (adapter) => googleAdapter(adapter, shown);
    case "xai":
      return (adapter) => xaiAdapter(adapter, shown);
    case "openai":
      return (adapter) => openaiAdapter(adapter, shown, model.provider === CODEX_PROVIDER, model.capabilities?.webSearch !== false);
  }
}

/**
 * Wraps Interchange's adapter for non-native/custom endpoints, routing OpenAI-compatible
 * models through the shared OpenAI-compatible adapter.
 */
export function customAdapter(model: Model): ((adapter: ProviderAdapter) => ProviderAdapter) | undefined {
  if (model.provider === "anthropic") return anthropicMaxTokensAdapter;
  if (!OPENAI_COMPAT_PROVIDERS.has(model.provider)) return undefined;
  return (adapter) => openaiCompatibleAdapter(adapter, model.baseURL);
}
