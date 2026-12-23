import { expect, test } from "bun:test";
import { designThemes } from "../skills.ts";
import { advise, type Advice } from "./advise.ts";
import definition from "./definition.ts";
import type { Outline } from "./schema.ts";

const SIDEBAR_RULE =
  /\.app:has\(\.app-nav > :nth-child\((\d+)\)\) \.app-nav \{/;
const THEMES = Object.entries(designThemes());

const flat = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ name: `S${i + 1}`, pages: [] }));
const lists = (...compared: boolean[]) =>
  compared.map((c, i) => ({
    name: `L${i + 1}`,
    fields: ["name", "date"],
    compared: c,
  }));
const outline = (shape: Partial<Outline>): Outline => ({
  mostlyOn: "computer",
  sections: [],
  lists: [],
  ...shape,
});

const single = { name: "tag", fields: ["label"], compared: true };
const top: Advice["navigation"] = { id: "top-bar", reason: "fewSections" };
const side: Advice["navigation"] = { id: "sidebar", reason: "manySections" };
const nested: Advice["navigation"] = { id: "sidebar", reason: "nestedPages" };
const cards: Advice["records"] = { id: "cards", reason: "browsed" };
const table: Advice["records"] = { id: "table", reason: "compared" };

test("navigation and records recommendation boundaries", () => {
  const nav = (shape: Partial<Outline>) => advise(outline(shape)).navigation;
  const rec = (shape: Partial<Outline>) => advise(outline(shape)).records;

  expect(nav({ sections: flat(1) })).toBeNull();
  expect(nav({ sections: flat(3) })).toEqual(top);
  expect(nav({ sections: flat(4) })).toEqual(side);
  expect(
    nav({ sections: [{ name: "Orders", pages: ["Returns"] }, ...flat(1)] }),
  ).toEqual(nested);
  expect(nav({ mostlyOn: "phone", sections: flat(8) })).toBeNull();
  expect(
    nav({
      sections: [
        { name: "Home", pages: [] },
        { name: "home", pages: [] },
      ],
    }),
  ).toBeNull();

  expect(rec({ lists: [single] })).toBeNull();
  expect(
    rec({
      lists: [{ name: "tag", fields: ["Label", "label"], compared: true }],
    }),
  ).toBeNull();
  expect(rec({ lists: lists(false) })).toEqual(cards);
  expect(rec({ lists: lists(true) })).toEqual(table);
  expect(rec({ lists: lists(true, false) })).toEqual(cards);
  expect(rec({ lists: lists(true, true, false) })).toEqual(table);
  expect(
    rec({
      lists: [
        single,
        ...lists(true),
        ...lists(true),
        { name: "note", fields: ["a", "b"], compared: false },
      ],
    }),
  ).toEqual(cards);
});

test.each(THEMES)(
  "the %s theme sidebar threshold matches advise",
  (theme, files) => {
    const css = files["styles.css"] ?? "";
    const match = SIDEBAR_RULE.exec(css);
    if (match === null) throw new Error(`${theme} has no sidebar rule`);
    const from = Number(match[1]);
    expect([
      advise(outline({ sections: flat(from - 1) })).navigation?.id,
      advise(outline({ sections: flat(from) })).navigation?.id,
    ]).toEqual(["top-bar", "sidebar"]);
  },
);

test("an even grid asked for on the scorecard recommends cards over the outline's table", () => {
  const recommended = (card?: object, unfinished?: true) => {
    const advice = definition.prepare?.(
      {},
      {
        "requirements.outline": outline({ lists: lists(true) }),
        "design.sliders": {
          values: {
            "friendly-authority": 2,
            "playful-serious": 2,
            "young-mature": 2,
            "mass-elite": 2,
          },
          ...(unfinished && { unfinished }),
        },
        "design.overrides": {
          inspiration: [],
          comments: { comments: [], writing: null },
          ...(card && { cardOverrides: { "young-mature/layout": card } }),
        },
      },
    );
    return advice?.records;
  };
  const words = { title: "As asked", not: "Not as it was" };
  const grid: Advice["records"] = { id: "cards", reason: "evenGrid" };
  expect(recommended({ ...words, picture: 2 })).toEqual(grid);
  expect(recommended({ ...words, picture: 4 })).toEqual(table);
  // Words alone, a card left as it was and an unfinished scorecard ask for no grid.
  expect(recommended(words)).toEqual(table);
  expect(recommended()).toEqual(table);
  expect(recommended({ ...words, picture: 2 }, true)).toEqual(table);
});
