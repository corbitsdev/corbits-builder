import { expect, test } from "bun:test";
import { type } from "arktype";
import {
  ModelProvider,
  StoredModelChoice,
} from "@corbits-builder/schemas/models";
import {
  MODEL_PROVIDERS,
  frozenModelChoice,
  invalidModelChoice,
  resolveModelChoice,
  tierBinding,
} from "./models.ts";

const writer = { setting: "writer", tier: "medium" } as const;

test("a project runs on the only connected provider's profile, a chosen one, or none", () => {
  expect(
    resolveModelChoice(MODEL_PROVIDERS, null, ["anthropic"]),
  ).toMatchObject({
    choice: { profile: "anthropic_default" },
  });
  expect(
    resolveModelChoice(MODEL_PROVIDERS, null, ["anthropic", "openai"]),
  ).toEqual({
    refused: "model_profile_required",
  });
  expect(resolveModelChoice(MODEL_PROVIDERS, null, [])).toEqual({
    refused: "model_provider_missing",
  });
  expect(
    resolveModelChoice(MODEL_PROVIDERS, { profile: "openai_default" }, [
      "anthropic",
      "openai",
    ]),
  ).toMatchObject({
    choice: { profile: "openai_default" },
  });
  // A stored choice this server no longer offers is no choice.
  expect(
    resolveModelChoice(MODEL_PROVIDERS, { profile: "gone_default" }, [
      "anthropic",
      "openai",
    ]),
  ).toEqual({
    refused: "model_profile_required",
  });
  expect(
    resolveModelChoice(MODEL_PROVIDERS, { profile: "openai_default" }, [
      "anthropic",
    ]),
  ).toMatchObject({
    choice: { profile: "anthropic_default" },
  });
  expect(
    resolveModelChoice(MODEL_PROVIDERS, { profile: "xai_default" }, [
      "anthropic",
      "openai",
    ]),
  ).toEqual({
    refused: "model_profile_required",
  });
  expect(
    frozenModelChoice(MODEL_PROVIDERS, { profile: "openai_default" }, [
      "anthropic",
    ]),
  ).toBeNull();
});

test("invalidModelChoice refuses activating a profile whose provider is not connected", () => {
  const custom = {
    id: "custom_mix",
    label: "Mix",
    tiers: {
      low: { provider: "anthropic", model: "claude-haiku-5-5", effort: "low" },
      medium: {
        provider: "openai",
        model: "gpt-6.1-terra",
        effort: "medium",
      },
      high: {
        provider: "anthropic",
        model: "claude-opus-5-5",
        effort: "medium",
      },
      max: { provider: "anthropic", model: "claude-opus-5-5", effort: "max" },
    },
  } as const;

  expect(
    invalidModelChoice(MODEL_PROVIDERS, { profile: "anthropic_default" }, [
      "anthropic",
    ]),
  ).toBeUndefined();
  expect(
    invalidModelChoice(MODEL_PROVIDERS, { profile: "openai_default" }, [
      "anthropic",
    ]),
  ).toBe("openai_default:low:unconnected:openai");
  expect(
    invalidModelChoice(
      MODEL_PROVIDERS,
      { profile: "custom_mix", custom: [custom] },
      ["anthropic"],
    ),
  ).toBe("custom_mix:medium:unconnected:openai");
  expect(
    invalidModelChoice(
      MODEL_PROVIDERS,
      { profile: "anthropic_default", custom: [custom] },
      ["anthropic"],
    ),
  ).toBeUndefined();
});

test("a saved profile keeps role overrides while older projects retain their assignments", () => {
  const choice = { profile: "xai_default" };
  const selected = resolveModelChoice(MODEL_PROVIDERS, choice, ["xai"]);
  if ("refused" in selected) throw new Error(selected.refused);
  const saved = StoredModelChoice.assert(
    JSON.parse(JSON.stringify(selected.choice)),
  );
  expect(tierBinding(MODEL_PROVIDERS, saved, writer)).toEqual(
    tierBinding(MODEL_PROVIDERS, choice, writer),
  );
  expect(frozenModelChoice(MODEL_PROVIDERS, saved)).toEqual(saved);

  // An older project's shipped id must not opt it into newly introduced overrides.
  const profile = saved.custom![0]!;
  const older = StoredModelChoice.assert({
    profile: profile.id,
    custom: [{ id: profile.id, label: profile.label, tiers: profile.tiers }],
  });
  const kept = frozenModelChoice(MODEL_PROVIDERS, older)!;
  expect(kept).toEqual(older);
  expect(tierBinding(MODEL_PROVIDERS, kept, writer)).toEqual(
    profile.tiers.medium,
  );
  expect(tierBinding(MODEL_PROVIDERS, saved, writer)).toEqual(
    profile.tiers.low,
  );
});

test("StoredModelChoice tolerates partial legacy overrides and ModelProvider preserves custom output-cap constraint", () => {
  const migrated = StoredModelChoice.assert({
    profile: "anthropic_high",
    overrides: { builder: { broken: true } },
  });
  expect(migrated).toEqual({ profile: "anthropic_default" });

  const invalidProvider = ModelProvider({
    id: "ollama",
    plugin: "openai-compatible",
    kind: "custom",
    label: "Ollama",
    hint: "OpenAI Chat Completions",
    baseURL: "http://127.0.0.1:11434/v1",
    models: [
      {
        id: "qwen3",
        contextWindow: 4096,
        maxOutputTokens: 4096,
        efforts: [],
      },
    ],
    connections: [],
  });
  expect(invalidProvider instanceof type.errors).toBe(true);
});
