import { NATIVE_WEB_DEFAULTS, type ModelFamilyProfile } from "./types.ts";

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
