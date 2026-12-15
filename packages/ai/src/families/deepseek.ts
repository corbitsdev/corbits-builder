import { COMPAT_SSE_DEFAULTS, type ModelFamilyProfile } from "./types.ts";

export const DEEPSEEK_FAMILY: ModelFamilyProfile = {
  id: "deepseek",
  matchers: [/(^|[/:_-])deepseek/i],
  defaultContextWindow: 128_000,
  defaultMaxOutputTokens: 32_768,
  ...COMPAT_SSE_DEFAULTS,
  reasoningField: "reasoning_content",
};
