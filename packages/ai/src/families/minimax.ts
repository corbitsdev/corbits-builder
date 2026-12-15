import { COMPAT_SSE_DEFAULTS, type ModelFamilyProfile } from "./types.ts";

export const MINIMAX_FAMILY: ModelFamilyProfile = {
  id: "minimax",
  matchers: [/(^|[/:_-])minimax/i],
  defaultContextWindow: 1_000_000,
  defaultMaxOutputTokens: 65_536,
  ...COMPAT_SSE_DEFAULTS,
  reasoningField: "reasoning_content",
};
