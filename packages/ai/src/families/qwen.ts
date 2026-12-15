import { COMPAT_SSE_DEFAULTS, type ModelFamilyProfile } from "./types.ts";

export const QWEN_FAMILY: ModelFamilyProfile = {
  id: "qwen",
  matchers: [/(^|[/:_-])(qwen|qwq)/i],
  defaultContextWindow: 262_144,
  defaultMaxOutputTokens: 65_536,
  ...COMPAT_SSE_DEFAULTS,
  reasoningField: "reasoning_content",
};
