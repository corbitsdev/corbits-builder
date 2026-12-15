export type ModelFamilyId =
  | "anthropic"
  | "openai"
  | "google"
  | "xai"
  | "qwen"
  | "kimi"
  | "deepseek"
  | "glm"
  | "minimax"
  | "meta"
  | "amazon"
  | "default";

export type ReasoningField = "reasoning_content" | "thinking" | "reasoning";

export type ModelFamilyProfile = Readonly<{
  id: ModelFamilyId;
  matchers: readonly RegExp[];
  defaultContextWindow: number;
  defaultMaxOutputTokens: number;
  nativeWebSearch: boolean;
  nativeWebFetch: boolean;
  reasoningField?: ReasoningField;
  normalizeSseChunk?: boolean;
  stripNullToolCalls?: boolean;
  stripReplayCitations?: boolean;
}>;

/** Shared defaults for OpenAI-compatible gateways and self-hosted endpoints. */
export const COMPAT_SSE_DEFAULTS = {
  nativeWebSearch: false,
  nativeWebFetch: false,
  normalizeSseChunk: true,
  stripNullToolCalls: true,
  stripReplayCitations: true,
} as const;

/** Shared defaults for providers with native web search and fetch on first-party endpoints. */
export const NATIVE_WEB_DEFAULTS = {
  nativeWebSearch: true,
  nativeWebFetch: true,
  normalizeSseChunk: true,
  stripNullToolCalls: true,
  stripReplayCitations: true,
} as const;

export const QWEN_FAMILY: ModelFamilyProfile = {
  id: "qwen",
  matchers: [/(^|[/:_-])(qwen|qwq)/i],
  defaultContextWindow: 262_144,
  defaultMaxOutputTokens: 65_536,
  ...COMPAT_SSE_DEFAULTS,
  reasoningField: "reasoning_content",
};

export const DEEPSEEK_FAMILY: ModelFamilyProfile = {
  id: "deepseek",
  matchers: [/(^|[/:_-])deepseek/i],
  defaultContextWindow: 128_000,
  defaultMaxOutputTokens: 32_768,
  ...COMPAT_SSE_DEFAULTS,
  reasoningField: "reasoning_content",
};

export const KIMI_FAMILY: ModelFamilyProfile = {
  id: "kimi",
  matchers: [/(^|[/:_-])(kimi|moonshot)/i],
  defaultContextWindow: 262_144,
  defaultMaxOutputTokens: 65_536,
  ...COMPAT_SSE_DEFAULTS,
  reasoningField: "reasoning_content",
};

export const GLM_FAMILY: ModelFamilyProfile = {
  id: "glm",
  matchers: [/(^|[/:_-])(glm|chatglm|zhipu)/i],
  defaultContextWindow: 200_000,
  defaultMaxOutputTokens: 32_768,
  ...COMPAT_SSE_DEFAULTS,
  reasoningField: "thinking",
};

export const MINIMAX_FAMILY: ModelFamilyProfile = {
  id: "minimax",
  matchers: [/(^|[/:_-])minimax/i],
  defaultContextWindow: 1_000_000,
  defaultMaxOutputTokens: 65_536,
  ...COMPAT_SSE_DEFAULTS,
  reasoningField: "reasoning_content",
};

export const META_FAMILY: ModelFamilyProfile = {
  id: "meta",
  matchers: [/(^|[/:_-])(meta-llama|llama)/i, /^meta\//i],
  defaultContextWindow: 1_000_000,
  defaultMaxOutputTokens: 32_768,
  ...COMPAT_SSE_DEFAULTS,
  reasoningField: "reasoning_content",
};

export const AMAZON_FAMILY: ModelFamilyProfile = {
  id: "amazon",
  matchers: [/(^|[/:_.-])nova([/:_.-]|$)/i, /(^|[/:_.-])amazon([/:_.-]|$)/i],
  defaultContextWindow: 300_000,
  defaultMaxOutputTokens: 16_384,
  ...COMPAT_SSE_DEFAULTS,
  reasoningField: "reasoning_content",
};

export const ANTHROPIC_FAMILY: ModelFamilyProfile = {
  id: "anthropic",
  matchers: [
    /(^|[/:_.-])(claude|anthropic)([/:_.-]|$)/i,
    /(^|[/:_-])(claude|anthropic)/i,
  ],
  defaultContextWindow: 1_000_000,
  defaultMaxOutputTokens: 32_000,
  ...NATIVE_WEB_DEFAULTS,
  reasoningField: "thinking",
};

export const GOOGLE_FAMILY: ModelFamilyProfile = {
  id: "google",
  matchers: [/(^|[/:_-])(gemini|gemma)/i, /^google\//i],
  defaultContextWindow: 1_048_576,
  defaultMaxOutputTokens: 65_536,
  ...NATIVE_WEB_DEFAULTS,
  reasoningField: "thinking",
};

export const XAI_FAMILY: ModelFamilyProfile = {
  id: "xai",
  matchers: [/(^|[/:_-])grok/i, /(^|[/:_-])x-ai\//i],
  defaultContextWindow: 500_000,
  defaultMaxOutputTokens: 65_536,
  ...NATIVE_WEB_DEFAULTS,
  reasoningField: "reasoning_content",
};

export const OPENAI_FAMILY: ModelFamilyProfile = {
  id: "openai",
  matchers: [
    /(^|[/:_-])(gpt|chatgpt|codex|openai\/)/i,
    /(^|[/:_-])(o1|o3|o4)([/:_.-]|$)/i,
  ],
  defaultContextWindow: 1_000_000,
  defaultMaxOutputTokens: 32_768,
  ...NATIVE_WEB_DEFAULTS,
  reasoningField: "reasoning",
};

export const DEFAULT_FAMILY: ModelFamilyProfile = {
  id: "default",
  matchers: [],
  defaultContextWindow: 128_000,
  defaultMaxOutputTokens: 16_384,
  ...COMPAT_SSE_DEFAULTS,
  reasoningField: "reasoning_content",
};

/** Ordered registry of model family profiles, ending with the generic OpenAI-compatible fallback. */
export const MODEL_FAMILIES: readonly ModelFamilyProfile[] = [
  QWEN_FAMILY,
  DEEPSEEK_FAMILY,
  KIMI_FAMILY,
  GLM_FAMILY,
  MINIMAX_FAMILY,
  META_FAMILY,
  AMAZON_FAMILY,
  ANTHROPIC_FAMILY,
  GOOGLE_FAMILY,
  XAI_FAMILY,
  OPENAI_FAMILY,
  DEFAULT_FAMILY,
];

const FAMILY_BY_ID = new Map<ModelFamilyId, ModelFamilyProfile>(
  MODEL_FAMILIES.map((family) => [family.id, family]),
);

export function matchesModelFamily(
  modelId: string,
  profile: ModelFamilyProfile,
): boolean {
  const id = modelId.trim();
  if (id === "") return false;
  return profile.matchers.some((pattern) => pattern.test(id));
}

/** Looks up a registered model family profile by its canonical ID. */
export function getModelFamily(id: ModelFamilyId): ModelFamilyProfile {
  return FAMILY_BY_ID.get(id) ?? DEFAULT_FAMILY;
}

/** Resolves a model ID (across direct APIs, OpenRouter, Zen, HuggingFace, Bedrock, or self-hosted) to its family profile. */
export function resolveModelFamily(modelId: string): ModelFamilyProfile {
  for (const family of MODEL_FAMILIES) {
    if (matchesModelFamily(modelId, family)) return family;
  }
  return DEFAULT_FAMILY;
}
