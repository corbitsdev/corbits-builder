// One record per provider entry (config/models.ts) and model. Adding a model is a record here.
// The window includes the reserved completion. The output budget a role runs with is its plugin's
// (an OutputBudget), and stays below the window so the prompt still fits. A missing record fails
// closed. How hard each role reasons is the profile's choice (config/models.ts), not the model's.
// A model counts its reasoning against a budget's cap. The Codex and xAI backends accept neither
// max_output_tokens nor temperature, and @corbits/codex-provider and @corbits/xai-provider omit
// both, so there the caps are not sent.

import type { PromptCache } from "@corbits-builder/inference-providers";
import type { OutputBudget } from "@corbits-builder/plugin";
import type { CustomModel } from "@corbits-builder/schemas/models";

type Effort = "low" | "medium" | "high" | "max";

export type ModelLimits = {
  contextWindow: number;
  /** The efforts the provider's adapter puts on the wire for this model; empty sends none. */
  efforts: readonly Effort[];
  // It may spend a whole output cap thinking, so a budget's thinking cap is the one it runs with.
  thinksLong?: true;
  // A person's own model runs every budget on the one output cap they set.
  maxOutputTokens?: number;
  // Absent for a provider that keeps no prompt cache.
  promptCache?: PromptCache;
};

const MINUTE_MS = 60_000;

// Each provider's prompt cache at the default retention, which is what every adapter asks for.
const anthropicCache: PromptCache = {
  softCapTokens: 170_000,
  ttlMs: 5 * MINUTE_MS,
};
// OpenAI keeps a prefix up to 10 minutes; waiting the whole bound never rewrites a warm one.
const openaiCache: PromptCache = {
  softCapTokens: 220_000,
  ttlMs: 10 * MINUTE_MS,
};
const xaiCache: PromptCache = { softCapTokens: 180_000, ttlMs: 5 * MINUTE_MS };
const geminiCache: PromptCache = {
  softCapTokens: 180_000,
  ttlMs: 5 * MINUTE_MS,
};

// A person's own model caches as the protocol its endpoint speaks, by the provider kind it runs on.
const CACHES_BY_KIND: Readonly<Record<string, PromptCache>> = {
  anthropic: anthropicCache,
  "openai-responses": openaiCache,
  codex: openaiCache,
  xai: xaiCache,
  "google-genai": geminiCache,
};

const allEfforts: readonly Effort[] = ["low", "medium", "high", "max"];
const standardEfforts: readonly Effort[] = ["low", "medium", "high"];

// context_window of each model in the Codex CLI catalog, openai/codex@b1e72963c3
// codex-rs/models-manager/models.json (the catalog @corbits/codex-provider cites for
// CODEX_DEFAULT_MODELS). Every one lists low, medium and high; @corbits/codex-provider maps max
// to the model's highest listed level up to max. gpt-6.1-terra is not in that catalog; the ChatGPT
// login serves it, so it takes the same window as gpt-6.1-sol. gpt-6.2-astra and gpt-6.2-sol are
// not in @corbits/codex-provider 0.1.5's catalog either, so the adapter downgrades max to high
// for them and only low, medium and high reach the wire.
const codex = (
  contextWindow: number,
  efforts: readonly Effort[] = allEfforts,
): ModelLimits => ({
  contextWindow,
  efforts,
  promptCache: openaiCache,
});

// Grok takes a 500K window with up to 64K output, and xAI's prompt cache, on the login proxy and
// the xAI API alike.
const xai: ModelLimits = {
  contextWindow: 500000,
  efforts: allEfforts,
  promptCache: xaiCache,
};

// No role turn is measured on these models yet, so they take the budgets' caps, here sent as max
// output, with no temperature. Claude: 1M window, 128K output including thinking
// (platform.claude.com models overview). Gemini: 1048576 input (Argon: input and output together)
// and 65536 output (ai.google.dev model pages). Both adapters put every effort on the wire.
// Claude's thinking counts against max_tokens, and a designer can spend a whole budget thinking
// through a mockup and write nothing, so it runs a budget's thinking cap.
const claude: ModelLimits = {
  contextWindow: 1_000_000,
  efforts: allEfforts,
  thinksLong: true,
  promptCache: anthropicCache,
};
const gemini: ModelLimits = {
  contextWindow: 1_048_576,
  efforts: allEfforts,
  promptCache: geminiCache,
};

// The OpenAI API window is 1050000 with 128000 output, but input above 272000 is billed at twice
// the rate and output at 1.5x (developers.openai.com/api/docs/models), so the budget stops there.
// Every model takes all four efforts. Whether they accept temperature is unverified, so none is
// sent; the role caps are sent as max_output_tokens.
const openai: ModelLimits = {
  contextWindow: 272000,
  efforts: allEfforts,
  promptCache: openaiCache,
};

const bySource: Record<string, ModelLimits> = {
  "openai\u0000gpt-6.2-astra": openai,
  "openai\u0000gpt-6.2-sol": openai,
  "openai\u0000gpt-6-astra": openai,
  "openai\u0000gpt-6.1-sol": openai,
  "openai\u0000gpt-6.1-terra": openai,
  "openai\u0000gpt-6-luna": openai,
  "anthropic\u0000claude-opus-5-5": claude,
  "anthropic\u0000claude-sonnet-5-5": claude,
  "anthropic\u0000claude-haiku-5-5": claude,
  "anthropic\u0000claude-fable-5-1": claude,
  "google\u0000gemini-4-argon": gemini,
  "google\u0000gemini-3.8-flash": gemini,
  "google\u0000gemini-3.5-flash-lite": gemini,
  "codex\u0000gpt-6.2-astra": codex(272000, standardEfforts),
  "codex\u0000gpt-6.2-sol": codex(272000, standardEfforts),
  "codex\u0000gpt-6.1-sol": codex(272000),
  "codex\u0000gpt-6.1-terra": codex(272000),
  "codex\u0000gpt-6-astra": codex(272000),
  "codex\u0000gpt-6-sol": codex(272000),
  "codex\u0000gpt-6-luna": codex(272000),
  "codex\u0000gpt-5.6-sol": codex(272000),
  "codex\u0000gpt-5.6-terra": codex(272000),
  "codex\u0000gpt-5.6-luna": codex(272000),
  "xai\u0000grok-4.7": xai,
  "xai\u0000grok-4.7-build-fast": xai,
  "xai\u0000grok-4.6": xai,
  "xai\u0000grok-4.5": xai,
  "xai-api\u0000grok-4.7": xai,
  "xai-api\u0000grok-4.7-build-fast": xai,
  "xai-api\u0000grok-4.6": xai,
  "xai-api\u0000grok-4.5": xai,
};

export function modelLimits(
  provider: string,
  model: string,
): ModelLimits | undefined {
  return bySource[`${provider}\u0000${model}`];
}

// A person's own model runs every budget on the one output cap they set, and is sent no effort.
export function customModelLimits(
  model: CustomModel,
  kind: string,
): ModelLimits {
  const promptCache = CACHES_BY_KIND[kind];
  return {
    contextWindow: model.contextWindow,
    efforts: [],
    maxOutputTokens: model.maxOutputTokens,
    ...(promptCache === undefined ? {} : { promptCache }),
  };
}

/** The output cap and temperature a budget runs with on a model. */
export function budgetOn(
  limits: ModelLimits,
  budget: OutputBudget,
): { maxOutputTokens: number; temperature?: number } {
  if (limits.maxOutputTokens !== undefined)
    return { maxOutputTokens: limits.maxOutputTokens };
  const maxOutputTokens =
    limits.thinksLong && budget.thinking !== undefined
      ? budget.thinking
      : budget.maxOutputTokens;
  if (budget.temperature === undefined) return { maxOutputTokens };
  return { maxOutputTokens, temperature: budget.temperature };
}

/**
 * The effort a model is sent for a profile's effort, and the lower one a checked run's routine
 * turns take: the highest the model takes below it. None when the model does not take the effort.
 */
export function effortsOn(
  limits: ModelLimits,
  effort: Effort,
): { effort?: Effort; routineEffort?: Effort } {
  if (!limits.efforts.includes(effort)) return {};
  const below = allEfforts
    .slice(0, allEfforts.indexOf(effort))
    .findLast((each) => limits.efforts.includes(each));
  return { effort, ...(below === undefined ? {} : { routineEffort: below }) };
}
