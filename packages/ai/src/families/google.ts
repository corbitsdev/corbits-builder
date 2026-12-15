import { NATIVE_WEB_DEFAULTS, type ModelFamilyProfile } from "./types.ts";

export const GOOGLE_FAMILY: ModelFamilyProfile = {
  id: "google",
  matchers: [/(^|[/:_-])(gemini|gemma)/i, /^google\//i],
  defaultContextWindow: 1_048_576,
  defaultMaxOutputTokens: 65_536,
  ...NATIVE_WEB_DEFAULTS,
  reasoningField: "thinking",
};
