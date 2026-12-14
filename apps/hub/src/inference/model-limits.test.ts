import { expect, test } from "bun:test";
import { customModelLimits, modelLimits } from "./model-limits.ts";

test("Grok takes xAI's prompt cache on the xAI API as on the login", () => {
  expect(modelLimits("xai-api", "grok-4.7")?.promptCache).toEqual(
    modelLimits("xai", "grok-4.7")?.promptCache,
  );
  expect(modelLimits("xai-api", "grok-4.7")?.promptCache).not.toEqual(
    modelLimits("openai", "gpt-6.1-sol")?.promptCache,
  );
});

test("a person's own model caches as the provider kind it runs on, or not at all", () => {
  const model = {
    id: "mine",
    label: "Mine",
    contextWindow: 100_000,
    maxOutputTokens: 8_000,
  };
  expect(customModelLimits(model, "anthropic").promptCache).toEqual(
    modelLimits("anthropic", "claude-opus-5-5")?.promptCache,
  );
  expect(
    customModelLimits(model, "openai-compatible").promptCache,
  ).toBeUndefined();
});
