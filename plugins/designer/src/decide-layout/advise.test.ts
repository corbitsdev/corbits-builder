import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { advise, type Advice } from "./advise.ts";
import type { Outline } from "./schema.ts";

const SIDEBAR_RULE =
  /\.app:has\(\.app-nav > :nth-child\((\d+)\)\) \.app-nav \{/;
const THEMES = [
  "console",
  "editorial",
  "friendly",
  "modern-sleek",
  "workbench",
];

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

test.each(THEMES)("the %s theme sidebar threshold matches advise", (theme) => {
  const css = readFileSync(
    join(import.meta.dir, "../../themes", theme, "designs/styles.css"),
    "utf8",
  );
  const match = SIDEBAR_RULE.exec(css);
  if (match === null) throw new Error(`${theme} has no sidebar rule`);
  const from = Number(match[1]);
  expect([
    advise(outline({ sections: flat(from - 1) })).navigation?.id,
    advise(outline({ sections: flat(from) })).navigation?.id,
  ]).toEqual(["top-bar", "sidebar"]);
});
