import { expect, test } from "bun:test";
import { slidersOf, type Draft } from "../design-application/guided.ts";
import { scorecardLook } from "../design-application/looks.ts";
import type { CardOverrides, SliderValues } from "./schema.ts";
import { buttonLabel, draws, pictures, scorecard } from "./traits.ts";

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

test("the panels card is gray while the surfaces are, unless a comment colored either card", () => {
  const panels = (draft: Draft) => {
    const card = scorecard(
      slidersOf(draft).values,
      draft.overrides?.cardOverrides,
    )
      .flatMap(({ cards }) => cards)
      .find(({ key }) => key === "young-mature/decoration");
    if (card === undefined) throw new Error("No panels card");
    return [card.gray, draws(card, "primary")];
  };
  const own = (values: Record<string, string>) => ({
    title: "Purple",
    not: "Not gray",
    values,
  });
  const gray = { "playful-serious": 4, "young-mature": 1 } as const;
  const purple = own({ "color.light.primary": "#7c3aed" });
  expect(panels(at(gray))).toEqual([true, false]);
  expect(panels(at({ ...gray, "playful-serious": 3 }))).toEqual([false, true]);
  expect(panels(at(gray, { "playful-serious/accent": purple }))).toEqual([
    false,
    true,
  ]);
  expect(panels(at(gray, { "young-mature/decoration": purple }))).toEqual([
    false,
    true,
  ]);
  const rounder = own({ "radius.lg": "24px" });
  expect(panels(at(gray, { "young-mature/decoration": rounder }))).toEqual([
    true,
    false,
  ]);
  expect(changed(at({ ...gray, "playful-serious": 3 }), at(gray))).toContain(
    "young-mature/decoration",
  );
});

test("the example button takes its own words and an outline in its own color", () => {
  const buttons = "mass-elite/buttons";
  const own = { title: "Green outlined buttons", not: "Not filled" };
  const outlined = { ...START, "mass-elite": 3 } as const;
  const values = { "color.light.primary": "#21633c" };
  const vocabulary = { title: "Library words", not: "Not jargon" };
  const label = (cards: CardOverrides) => buttonLabel(scorecard(START, cards));
  const words = { "mass-elite/vocabulary": { ...vocabulary, sample: "Lend" } };
  expect(label(words)).toBe("Lend");
  expect(label({ ...words, [buttons]: { ...own, sample: "Add book" } })).toBe(
    "Add book",
  );

  const inked = (cards: CardOverrides) =>
    scorecard(outlined, cards)
      .flatMap((section) => section.cards)
      .filter(({ key }) => key === buttons)
      .map((card) => [card.inked, draws(card, "primary")]);
  expect(inked({ [buttons]: own })).toEqual([[false, false]]);
  expect(inked({ [buttons]: { ...own, values } })).toEqual([[true, true]]);
});
