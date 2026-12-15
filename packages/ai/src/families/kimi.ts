import { COMPAT_SSE_DEFAULTS, type ModelFamilyProfile } from "./types.ts";

export const KIMI_FAMILY: ModelFamilyProfile = {
  id: "kimi",
  matchers: [/(^|[/:_-])(kimi|moonshot)/i],
  defaultContextWindow: 262_144,
  defaultMaxOutputTokens: 65_536,
  ...COMPAT_SSE_DEFAULTS,
  reasoningField: "reasoning_content",
};
