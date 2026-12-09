import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type } from "arktype";
import { advise, type Advice } from "./advise.ts";
import { Outline } from "./schema.ts";

const SIDEBAR_RULE =
  /\.app:has\(\.app-nav > :nth-child\((\d+)\)\) \.app-nav \{/;
const THEMES = [
  "console",
  "editorial",
  "friendly",
  "modern-sleek",
  "workbench",
];

const cards = { id: "cards", reason: "browsed" } as const;
const sidebarForMany = { id: "sidebar", reason: "manySections" } as const;
const table = { id: "table", reason: "compared" } as const;
const topBar = { id: "top-bar", reason: "fewSections" } as const;

const valid = {
  mostlyOn: "computer",
  sections: [{ name: "Orders", pages: ["Returns"] }],
  lists: [{ name: "order", fields: ["number", "total"], compared: true }],
};

function flat(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    name: `Section ${index + 1}`,
    pages: [],
  }));
}

function lists(...compared: boolean[]) {
  return compared.map((each, index) => ({
    name: `List ${index + 1}`,
    fields: ["name", "date"],
    compared: each,
  }));
}

function outline(shape: Partial<Outline>): Outline {
  return { mostlyOn: "computer", sections: [], lists: [], ...shape };
}

test.each<[string, Outline, Advice["navigation"]]>([
  ["one section is not asked", outline({ sections: flat(1) }), null],
  ["two flat sections get a top bar", outline({ sections: flat(2) }), topBar],
  ["three flat sections get a top bar", outline({ sections: flat(3) }), topBar],
  [
    "four flat sections get a sidebar",
    outline({ sections: flat(4) }),
    sidebarForMany,
  ],
  [
    "a section with its own pages gets a sidebar",
    outline({
      sections: [
        { name: "Orders", pages: ["Returns"] },
        { name: "Settings", pages: [] },
      ],
    }),
    { id: "sidebar", reason: "nestedPages" },
  ],
  [
    "many sections on a phone are not asked",
    outline({ mostlyOn: "phone", sections: flat(8) }),
    null,
  ],
  [
    "names differing only by case count once",
    outline({
      sections: [
        { name: "Home", pages: [] },
        { name: "home", pages: [] },
      ],
    }),
    null,
  ],
  [
    "four sections with one name repeated get a top bar",
    outline({ sections: [...flat(3), { name: "Section 3", pages: [] }] }),
    topBar,
  ],
])("navigation: %s", (_name, shape, expected) => {
  expect(advise(shape).navigation).toEqual(expected);
});

test.each<[string, Outline, Advice["records"]]>([
  [
    "a list of one field is not asked",
    outline({ lists: [{ name: "tag", fields: ["label"], compared: true }] }),
    null,
  ],
  [
    "fields differing only by case count once",
    outline({
      lists: [{ name: "tag", fields: ["Label", "label"], compared: true }],
    }),
    null,
  ],
  ["a browsed list gets cards", outline({ lists: lists(false) }), cards],
  ["a compared list gets a table", outline({ lists: lists(true) }), table],
  [
    "a compared list on a phone gets a table",
    outline({ mostlyOn: "phone", lists: lists(true) }),
    table,
  ],
  [
    "one compared list of two is a tie and gets cards",
    outline({ lists: lists(true, false) }),
    cards,
  ],
  [
    "two compared lists of three get a table",
    outline({ lists: lists(true, true, false) }),
    table,
  ],
  [
    "one compared list of three gets cards",
    outline({ lists: lists(true, false, false) }),
    cards,
  ],
  [
    "a compared list of one field does not count",
    outline({
      lists: [
        { name: "tag", fields: ["label"], compared: true },
        ...lists(true, false),
      ],
    }),
    cards,
  ],
  [
    "a repeated list counts once",
    outline({
      lists: [
        ...lists(true),
        ...lists(true),
        { name: "note", fields: ["title", "date"], compared: false },
      ],
    }),
    cards,
  ],
])("records: %s", (_name, shape, expected) => {
  expect(advise(shape).records).toEqual(expected);
});

test.each(THEMES)(
  "the %s theme turns on its sidebar where advise does",
  (theme) => {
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
  },
);

test.each<[string, unknown, string[]]>([
  ["a valid outline is accepted", valid, []],
  ["an unknown key is refused", { ...valid, theme: "dark" }, ["theme"]],
  [
    "a blank section name is refused",
    { ...valid, sections: [{ name: "  ", pages: [] }] },
    ["sections[0].name"],
  ],
  [
    "a device it does not know is refused",
    { ...valid, mostlyOn: "tablet" },
    ["mostlyOn"],
  ],
  [
    "too many sections are refused",
    { ...valid, sections: Array(21).fill({ name: "Orders", pages: [] }) },
    ["sections"],
  ],
  [
    "too many fields are refused",
    {
      ...valid,
      lists: [{ name: "order", fields: Array(41).fill("x"), compared: true }],
    },
    ["lists[0].fields"],
  ],
])("%s", (_name, value, refusedAt) => {
  const result = Outline(value);
  let paths: string[] = [];
  if (result instanceof type.errors)
    paths = result.map((error) => error.path.stringify());
  expect(paths).toEqual(refusedAt);
});
