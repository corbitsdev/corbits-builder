import { type } from "arktype";
import { expect, test } from "bun:test";
import type { SliderValues } from "../../aesthetic/schema.ts";
import definition, { chosenOf } from "../definition.ts";
import { text } from "../text.ts";
import { NO_OVERRIDES } from "../draft.ts";
import { answerOf, askingOf } from "./prompt.ts";
import { MAX_WORDS_LENGTH, Output, VALUE } from "../schema.ts";

const WORDS = "Warm, like example.com";
const SAVED_VALUES: SliderValues = {
  "friendly-authority": 4,
  "playful-serious": 4,
  "young-mature": 1,
  "mass-elite": 4,
};
const SAVED_SLIDERS = { values: SAVED_VALUES, notes: "Crisp" };
const SAVED_OVERRIDES = { ...NO_OVERRIDES, notes: "Roomy tables" };

test("words before a pick go to chat unless materials are attached, quick pick with words, and word cap", () => {
  const card = {
    id: "board",
    source: "inspiration" as const,
    title: "Mood board",
  };
  expect(answerOf({}, WORDS, [card])).toBeUndefined();
  const attached = [{ ...card, materialNames: ["moodboard.png"] }];
  expect(answerOf({}, ` ${WORDS} `, attached)).toEqual({
    draft: {
      path: "inspiration",
      design: "",
      notes: {},
      ideas: WORDS,
      step: "color",
      palette: "quiet",
    },
  });
  expect(answerOf({ path: "quick", design: "quiet" }, WORDS)).toEqual({
    answer: { path: "quick", design: "quiet", details: WORDS },
  });
  expect(answerOf({ path: "quick", design: "" }, WORDS)).toBeUndefined();
  expect(
    answerOf(
      { path: "inspiration", design: "" },
      "a".repeat(MAX_WORDS_LENGTH + 1),
    ),
  ).toEqual({
    answer: { path: "inspiration", ideas: "a".repeat(MAX_WORDS_LENGTH) },
  });
});

test("files attached in the box answer as inspiration, unless a design is picked or a palette is set", () => {
  const alone = { path: "inspiration" as const, ideas: text.sharedFiles };
  expect(answerOf({}, "", undefined, true)).toEqual({ answer: alone });
  expect(answerOf({ path: "quick", design: "" }, "", undefined, true)).toEqual({
    answer: alone,
  });
  expect(answerOf({ path: "inspiration" }, WORDS, undefined, true)).toEqual({
    answer: { path: "inspiration", ideas: WORDS },
  });
  expect(
    answerOf({ path: "quick", design: "quiet" }, "", undefined, true),
  ).toEqual({ answer: { path: "quick", design: "quiet" } });
  expect(
    answerOf({ path: "inspiration", palette: "glass" }, "", undefined, true),
  ).toMatchObject({ draft: { step: "color", ideas: text.sharedFiles } });
});

test("inspiration with a palette already set opens on that palette", () => {
  expect(
    answerOf(
      { path: "inspiration", palette: "glass", pairing: "console" },
      WORDS,
    ),
  ).toEqual({ draft: { step: "color", ideas: WORDS } });
});

test("guided reopen preserves saved sliders and overrides, and fresh guided seeds coordinator inspiration", () => {
  expect(
    answerOf(
      {
        path: "guided",
        design: "",
        sliders: SAVED_SLIDERS,
        overrides: SAVED_OVERRIDES,
      },
      "",
    ),
  ).toEqual({
    draft: {
      step: "sliders",
      sliders: SAVED_SLIDERS,
      overrides: SAVED_OVERRIDES,
    },
  });

  const seeded = [
    {
      id: "handmade",
      source: "said" as const,
      title: "Hand-drawn touches",
      from: "You said",
      quote: "It should feel handmade.",
    },
  ];
  const opened = answerOf({ path: "guided", design: "" }, "", seeded);
  expect(opened).toMatchObject({
    draft: {
      step: "sliders",
      overrides: { inspiration: seeded },
    },
  });
});

test("inspiration-only settlement accepts omitted palette and pairing and clears prior tokens", () => {
  const parsed = Output({
    path: "inspiration",
    ideas: "Minimal Scandinavian paper look with forest green accents",
  });
  expect(parsed).not.toBeInstanceOf(type.errors);
  if (parsed instanceof type.errors) throw new Error(parsed.summary);
  expect(chosenOf(parsed)).toBe("Your inspiration");
  expect(definition.describe.says?.chose?.(parsed)).toBeUndefined();
  expect(
    definition.describe.says?.chose?.({ path: "quick", design: "quiet" }),
  ).toBe("Quiet");
  expect(
    definition.describe.says?.chose?.({
      path: "quick",
      design: "quiet",
      details: "Warm highlights",
    }),
  ).toBeUndefined();
  expect(definition.writes?.[VALUE.theme]?.(parsed)).toBeNull();
  expect(definition.writes?.[VALUE.tokens]?.(parsed)).toBeNull();
  expect(definition.writes?.[VALUE.sliders]?.(parsed)).toBeNull();
  expect(definition.writes?.[VALUE.overrides]?.(parsed)).toBeNull();
});

test("the way taken rides in the prompt box as a chip", () => {
  const { guided, inspiration } = text.ask.options;
  expect(askingOf({ path: "guided" }).chip).toBe(guided.chip);
  const inspired = askingOf({ path: "inspiration" });
  expect(inspired.chip).toBe(inspiration.chip);
  expect(inspired.placeholder).toBe(inspiration.placeholder);
  expect(askingOf({ path: "quick" }).chip).toBeUndefined();
});
