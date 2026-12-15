import { COMPAT_SSE_DEFAULTS, type ModelFamilyProfile } from "./types.ts";

export const DEFAULT_FAMILY: ModelFamilyProfile = {
  id: "default",
  matchers: [],
  defaultContextWindow: 128_000,
  defaultMaxOutputTokens: 16_384,
  ...COMPAT_SSE_DEFAULTS,
  reasoningField: "reasoning_content",
};
