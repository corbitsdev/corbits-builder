import { NATIVE_WEB_DEFAULTS, type ModelFamilyProfile } from "./types.ts";

export const XAI_FAMILY: ModelFamilyProfile = {
  id: "xai",
  matchers: [/(^|[/:_-])grok/i, /(^|[/:_-])x-ai\//i],
  defaultContextWindow: 500_000,
  defaultMaxOutputTokens: 65_536,
  ...NATIVE_WEB_DEFAULTS,
  reasoningField: "reasoning_content",
};
