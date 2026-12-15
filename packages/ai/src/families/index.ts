import { AMAZON_FAMILY } from "./amazon.ts";
import { ANTHROPIC_FAMILY } from "./anthropic.ts";
import { DEEPSEEK_FAMILY } from "./deepseek.ts";
import { DEFAULT_FAMILY } from "./default.ts";
import { GLM_FAMILY } from "./glm.ts";
import { GOOGLE_FAMILY } from "./google.ts";
import { KIMI_FAMILY } from "./kimi.ts";
import { META_FAMILY } from "./meta.ts";
import { MINIMAX_FAMILY } from "./minimax.ts";
import { OPENAI_FAMILY } from "./openai.ts";
import { QWEN_FAMILY } from "./qwen.ts";
import {
  COMPAT_SSE_DEFAULTS,
  NATIVE_WEB_DEFAULTS,
  matchesModelFamily,
  type ModelFamilyId,
  type ModelFamilyProfile,
  type ReasoningField,
} from "./types.ts";
import { XAI_FAMILY } from "./xai.ts";

export {
  AMAZON_FAMILY,
  ANTHROPIC_FAMILY,
  COMPAT_SSE_DEFAULTS,
  DEEPSEEK_FAMILY,
  DEFAULT_FAMILY,
  GLM_FAMILY,
  GOOGLE_FAMILY,
  KIMI_FAMILY,
  META_FAMILY,
  MINIMAX_FAMILY,
  NATIVE_WEB_DEFAULTS,
  OPENAI_FAMILY,
  QWEN_FAMILY,
  XAI_FAMILY,
  matchesModelFamily,
  type ModelFamilyId,
  type ModelFamilyProfile,
  type ReasoningField,
};

/** Ordered registry of model family profiles, ending with the generic OpenAI-compatible fallback. */
export const MODEL_FAMILIES: readonly ModelFamilyProfile[] = [
  QWEN_FAMILY,
  DEEPSEEK_FAMILY,
  KIMI_FAMILY,
  GLM_FAMILY,
  MINIMAX_FAMILY,
  META_FAMILY,
  AMAZON_FAMILY,
  ANTHROPIC_FAMILY,
  GOOGLE_FAMILY,
  XAI_FAMILY,
  OPENAI_FAMILY,
  DEFAULT_FAMILY,
];

const FAMILY_BY_ID: Readonly<Record<ModelFamilyId, ModelFamilyProfile>> = {
  anthropic: ANTHROPIC_FAMILY,
  openai: OPENAI_FAMILY,
  google: GOOGLE_FAMILY,
  xai: XAI_FAMILY,
  qwen: QWEN_FAMILY,
  kimi: KIMI_FAMILY,
  deepseek: DEEPSEEK_FAMILY,
  glm: GLM_FAMILY,
  minimax: MINIMAX_FAMILY,
  meta: META_FAMILY,
  amazon: AMAZON_FAMILY,
  default: DEFAULT_FAMILY,
};

/** Looks up a registered model family profile by its canonical ID. */
export function getModelFamily(id: ModelFamilyId): ModelFamilyProfile {
  return FAMILY_BY_ID[id];
}

/** Resolves a model ID (across direct APIs, OpenRouter, Zen, HuggingFace, Bedrock, or self-hosted) to its family profile. */
export function resolveModelFamily(modelId: string): ModelFamilyProfile {
  for (const family of MODEL_FAMILIES) {
    if (matchesModelFamily(modelId, family)) return family;
  }
  return DEFAULT_FAMILY;
}
