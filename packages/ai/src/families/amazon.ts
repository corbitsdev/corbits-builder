import { COMPAT_SSE_DEFAULTS, type ModelFamilyProfile } from "./types.ts";

export const AMAZON_FAMILY: ModelFamilyProfile = {
  id: "amazon",
  matchers: [/(^|[/:_.-])nova([/:_.-]|$)/i, /(^|[/:_.-])amazon([/:_.-]|$)/i],
  defaultContextWindow: 300_000,
  defaultMaxOutputTokens: 16_384,
  ...COMPAT_SSE_DEFAULTS,
  reasoningField: "reasoning_content",
};
