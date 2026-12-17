import { expect, test } from "bun:test";
import { StoredModelChoice } from "./models.ts";

const boundTo = (provider: string) => ({
  provider,
  model: "gpt-6-luna",
  effort: "low",
});
const tiersOn = (provider: string) => ({
  low: boundTo(provider),
  medium: boundTo(provider),
  high: boundTo(provider),
  max: boundTo(provider),
});
const codexRoles = {
  coordinator: boundTo("codex"),
  writer: boundTo("codex"),
  designer: boundTo("codex"),
  builder: boundTo("codex"),
  reviewer: boundTo("codex"),
};

for (const [label, stored, current] of [
  [
    "a shipped profile from before profiles had tiers",
    { profile: "anthropic_high", overrides: {} },
    { profile: "anthropic_default" },
  ],
  [
    "a shipped ChatGPT profile from before profiles had tiers",
    { profile: "codex_high", overrides: {} },
    { profile: "chatgpt_default" },
  ],
  [
    "a custom profile bound by role to the old ChatGPT provider",
    {
      profile: "mine",
      overrides: {},
      custom: [{ id: "mine", label: "Mine", roles: codexRoles }],
    },
    {
      profile: "mine",
      custom: [{ id: "mine", label: "Mine", tiers: tiersOn("chatgpt") }],
    },
  ],
  [
    "frozen overrides bound to the old ChatGPT provider",
    { profile: "codex_high", overrides: codexRoles },
    {
      profile: "chatgpt_default_frozen",
      custom: [
        {
          id: "chatgpt_default_frozen",
          label: "chatgpt_default_frozen",
          tiers: tiersOn("chatgpt"),
        },
      ],
    },
  ],
  [
    "a custom profile bound by tier to the old ChatGPT provider",
    {
      profile: "codex_default",
      custom: [{ id: "mine", label: "Mine", tiers: tiersOn("codex") }],
    },
    {
      profile: "chatgpt_default",
      custom: [{ id: "mine", label: "Mine", tiers: tiersOn("chatgpt") }],
    },
  ],
] as const) {
  test(`${label} is read under the current names`, () => {
    const read: unknown = StoredModelChoice(stored);
    expect(read).toEqual(current);
  });
}
