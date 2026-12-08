import { expect, test } from "bun:test";
import { resolveAgentPrompt } from "./catalog.ts";

test("resolveAgentPrompt checks provider/model, model, provider, then default without hyphen-splitting", () => {
  const variants = {
    "codex/gpt-6.2-astra": "codex-astra-prompt",
    "openai/gpt-6.2-sol": "openai-sol-prompt",
    "gpt-6.2-astra": "model-astra-prompt",
    openai: "openai-prompt",
    codex: "codex-prompt",
    anthropic: "anthropic-prompt",
  };
  const cases = [
    {
      source: { provider: "codex", model: "gpt-6.2-astra" },
      expected: "codex-astra-prompt",
    },
    {
      source: { provider: "openai", model: "gpt-6.2-sol" },
      expected: "openai-sol-prompt",
    },
    {
      source: { provider: "openai", model: "gpt-6.2-astra" },
      expected: "model-astra-prompt",
    },
    {
      source: { provider: "openai", model: "gpt-6.1-sol" },
      expected: "openai-prompt",
    },
    {
      source: { provider: "codex", model: "gpt-6.1-sol" },
      expected: "codex-prompt",
    },
    {
      source: { provider: "anthropic", model: "claude-opus-5-5" },
      expected: "anthropic-prompt",
    },
    {
      source: { provider: "xai-api", model: "grok-4" },
      expected: "default-prompt",
    },
    {
      source: { provider: "openai-compatible", model: "grok-4" },
      expected: "default-prompt",
    },
    {
      source: { provider: "google", model: "gemini-3.5-pro" },
      expected: "default-prompt",
    },
  ];
  for (const { source, expected } of cases) {
    expect(resolveAgentPrompt("default-prompt", variants, source)).toBe(
      expected,
    );
  }
  expect(
    resolveAgentPrompt(
      "default-prompt",
      { ...variants, "xai-api": "xai-prompt" },
      { provider: "xai-api", model: "grok-4" },
    ),
  ).toBe("xai-prompt");
  expect(
    resolveAgentPrompt(
      "default-prompt",
      { ...variants, "grok-4": "grok-prompt" },
      { provider: "xai-api", model: "grok-4" },
    ),
  ).toBe("grok-prompt");
  expect(
    resolveAgentPrompt("default-prompt", undefined, {
      provider: "codex",
      model: "gpt-6.2-astra",
    }),
  ).toBe("default-prompt");
});
