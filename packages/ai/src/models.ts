import type { Effort } from "./catalog.ts";
import {
  resolveModelFamily,
  type ModelFamilyProfile,
} from "./families/index.ts";

export type ModelCapabilities = {
  /** Whether the active model's provider runs native web search inside the model call. */
  webSearch?: boolean;
  /** Whether the active model's provider runs native web page fetching inside the model call. */
  webFetch?: boolean;
};

export type Model = {
  /** Provider adapter id: anthropic, openai, openai-responses, openai-compatible, google-genai, or codex. */
  provider: string;
  baseURL: string;
  model: string;
  /** A sign-in's key changes as it refreshes, so it is read on every call. */
  key: string | (() => string);
  maxTokens?: number;
  effort?: Effort;
  /**
   * Tokens the model reads and writes in one call, output included. Unknown, the conversation is
   * compacted only when the provider refuses it as too long.
   */
  contextWindow?: number;
  /** Explicit capability overrides for hosted provider tools, such as web search and fetch. */
  capabilities?: ModelCapabilities;
  /** The adapter's provider-specific settings, such as the ChatGPT account a sign-in names. */
  quirks?: Record<string, string>;
};

/** Resolves the declarative family profile for a configured model. */
export function modelFamilyProfile(
  model: Pick<Model, "model">,
): ModelFamilyProfile {
  return resolveModelFamily(model.model);
}

/** Effective context window for a model, falling back to its family profile default. */
export function modelContextWindow(
  model: Pick<Model, "model" | "contextWindow">,
): number {
  return (
    model.contextWindow ?? resolveModelFamily(model.model).defaultContextWindow
  );
}

/** Effective max output tokens for a model, falling back to its family profile default. */
export function modelMaxOutputTokens(
  model: Pick<Model, "model" | "maxTokens">,
): number {
  return (
    model.maxTokens ?? resolveModelFamily(model.model).defaultMaxOutputTokens
  );
}
