import { expect, test } from "bun:test";
import { slidersOf, type Draft } from "../design-application/guided.ts";
import { scorecardLook } from "../design-application/looks.ts";
import type { SliderValues } from "./schema.ts";
import { pictures, scorecard } from "./traits.ts";

const START: SliderValues = slidersOf({}).values;

function changed(before: Draft, after: Draft): string[] {
  const drawn = [before, after].map((draft) =>
    pictures(
      scorecard(slidersOf(draft).values, draft.overrides?.cardOverrides),
      scorecardLook(draft).light,
    ),
  );
  const [old, now] = drawn;
  return [...(now ?? [])]
    .filter(([key, picture]) => old?.get(key) !== picture)
    .map(([key]) => key);
}

const at = (values: Partial<SliderValues>, cardOverrides = {}): Draft => ({
  path: "guided",
  sliders: { values: { ...START, ...values } },
  overrides: {
    inspiration: [],
    comments: { comments: [], writing: null },
    cardOverrides,
  },
});

test("a slider that leaves the colors and fonts alone changes only its own cards", () => {
  expect(
    changed(at({ "playful-serious": 2 }), at({ "playful-serious": 3 })),
  ).toEqual([
    "playful-serious/accent",
    "playful-serious/empty-states",
    "playful-serious/motion",
  ]);
});

test("a slider that switches the suggested colors changes cards in other sections too", () => {
  const keys = changed(at({ "young-mature": 3 }), at({ "young-mature": 2 }));
  expect(keys).toContain("young-mature/typeface");
  expect(keys).toContain("mass-elite/buttons");
});

test("a card a comment changed keeps its picture when its slider moves", () => {
  const cards = {
    "friendly-authority/corners": {
      title: "Rounder corners",
      not: "Not sharp",
      values: { "radius.md": "24px" },
    },
  };
  expect(
    changed(
      at({ "friendly-authority": 1 }, cards),
      at({ "friendly-authority": 2 }, cards),
    ),
  ).not.toContain("friendly-authority/corners");
});
