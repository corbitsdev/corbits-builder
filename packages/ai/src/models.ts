import type { Effort } from "./catalog.ts";

export type ModelCapabilities = {
  /** Whether the active model's provider runs native web search inside the model call. */
  webSearch?: boolean;
  /** Whether the active model's provider runs native web page fetching inside the model call. */
  webFetch?: boolean;
};

export type Model = {
  /** Provider adapter id: anthropic, openai, openai-responses, openai-compatible, google-genai, or chatgpt. */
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
