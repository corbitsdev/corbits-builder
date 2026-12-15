import { NATIVE_WEB_DEFAULTS, type ModelFamilyProfile } from "./types.ts";

export const OPENAI_FAMILY: ModelFamilyProfile = {
  id: "openai",
  matchers: [
    /(^|[/:_-])(gpt|chatgpt|codex|openai\/)/i,
    /(^|[/:_-])(o1|o3|o4)([/:_.-]|$)/i,
  ],
  defaultContextWindow: 1_000_000,
  defaultMaxOutputTokens: 32_768,
  ...NATIVE_WEB_DEFAULTS,
  reasoningField: "reasoning",
};
