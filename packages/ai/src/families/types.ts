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

export function matchesModelFamily(
  modelId: string,
  profile: ModelFamilyProfile,
): boolean {
  const id = modelId.trim();
  if (id === "") return false;
  return profile.matchers.some((pattern) => pattern.test(id));
}
