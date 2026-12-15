import { COMPAT_SSE_DEFAULTS, type ModelFamilyProfile } from "./types.ts";

export const GLM_FAMILY: ModelFamilyProfile = {
  id: "glm",
  matchers: [/(^|[/:_-])(glm|chatglm|zhipu)/i],
  defaultContextWindow: 200_000,
  defaultMaxOutputTokens: 32_768,
  ...COMPAT_SSE_DEFAULTS,
  reasoningField: "thinking",
};
