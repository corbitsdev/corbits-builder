import { COMPAT_SSE_DEFAULTS, type ModelFamilyProfile } from "./types.ts";

export const META_FAMILY: ModelFamilyProfile = {
  id: "meta",
  matchers: [/(^|[/:_-])(meta-llama|llama)/i, /^meta\//i],
  defaultContextWindow: 1_000_000,
  defaultMaxOutputTokens: 32_768,
  ...COMPAT_SSE_DEFAULTS,
  reasoningField: "reasoning_content",
};
