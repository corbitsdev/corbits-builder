import { expect, test } from "bun:test";
import { GUIDED_START } from "./guided.ts";
import { LOOK_SAMPLE, STEP_SAMPLE, withoutHiddenBlur } from "./look-sample.ts";
import { homeOf, lookOf } from "./looks.ts";
import type { MadePalettes } from "./made-palettes.ts";
import { pageInQuickDesign } from "./page-look.ts";
import { pairings, palettesWith } from "./palettes-and-pairings.ts";
import { quickDesigns } from "./quick-designs.ts";

const MADE_FOR_APP: MadePalettes = [
  {
    name: "Patisserie",
    why: "Cream walls and dark green doors.",
    page: "#f4eddc",
    card: "#fffdf6",
    text: "#1b3327",
    main: "#1e3d2f",
    highlight: "#c9a86a",
  },
  {
    name: "Night Sky",
    why: "The sky an hour after sunset.",
    page: "#0a1838",
    card: "#14244c",
    text: "#eef2fb",
    main: "#ffd400",
    highlight: "#7fb0ff",
  },
];

// The step sample leaves these out on purpose. Sizes and motion stay the sample's own so no box
// moves between looks, a gap follows space-3 alone, and the rest color parts the sample does not
// draw.
const HELD_STILL = new Set([
  "font-size-body",
  "font-size-display",
  "duration-micro",
  "duration-standard",
  "duration-large",
  "ease-out",
  "ease-in-out",
  "space-1",
  "space-2",
  "space-4",
  "space-6",
  "space-8",
  "space-12",
  "space-16",
  "segmented-track",
  "segmented-thumb",
  "scene-bottom",
  "scene-counter",
  "field-line",
]);

test("the step sample draws every token a guided step can change but the ones it holds still", () => {
  for (const palette of palettesWith(MADE_FOR_APP))
    for (const pairing of pairings) {
      const look = lookOf({
        ...GUIDED_START,
        palettes: MADE_FOR_APP,
        palette: palette.id,
        pairing: pairing.id,
      });
      if (look === undefined) throw new Error(`${palette.id} draws no look`);
      for (const token of Object.keys(look.light)) {
        if (HELD_STILL.has(token)) continue;
        expect(STEP_SAMPLE).toMatch(new RegExp(`var\\(--${token}[,)]`));
      }
    }
});

test("the step sample sets its own text sizes, so a pairing changes only the letters", () => {
  expect(STEP_SAMPLE).not.toMatch(/var\(--font-size-/);
  expect(STEP_SAMPLE).not.toContain("<script");
});

test("a card blurs its backdrop only in a scheme whose fill is see-through", () => {
  const blurOf = (palette: string) => {
    const look = lookOf({ ...GUIDED_START, palette, pairing: palette });
    if (look === undefined) throw new Error(`${palette} draws no look`);
    const shown = withoutHiddenBlur(look);
    // The step preview must still pass the look check that every page goes through.
    pageInQuickDesign(STEP_SAMPLE, { look: shown });
    return [shown.light["material-blur"], shown.dark["material-blur"]];
  };
  expect(blurOf("quiet")).toEqual(["0px", "0px"]);
  expect(blurOf("glass")).toEqual(["20px", "20px"]);
});

test("the step sample opens a palette made for the app in its own mode and colors", () => {
  for (const [name, home, page] of [
    ["Patisserie", "light", "#f4eddc"],
    ["Night Sky", "dark", "#0a1838"],
  ] as const) {
    const draft = {
      ...GUIDED_START,
      palettes: MADE_FOR_APP,
      palette: `app:${name}`,
    };
    const look = lookOf(draft);
    if (look === undefined) throw new Error(`${name} draws no look`);
    const html = pageInQuickDesign(STEP_SAMPLE, {
      look: withoutHiddenBlur(look),
      home: homeOf(draft),
    });
    expect(html).toContain(`<html lang="en" class="${home}">`);
    expect(html).toContain(`--background:${page}`);
  }
});

// A family a token file adds must be checked on the font service before it joins this list.
test("the six cards load every face their token files lead with but Apple's", () => {
  const loaded = new Set<string>();
  for (const design of quickDesigns)
    for (const [, family] of pageInQuickDesign(LOOK_SAMPLE, design).matchAll(
      /family=([^:]+):/g,
    ))
      if (family !== undefined) loaded.add(family.replaceAll("+", " "));
  expect([...loaded].sort()).toEqual([
    "Bricolage Grotesque",
    "DM Sans",
    "Geist",
    "Instrument Serif",
    "Inter",
    "JetBrains Mono",
    "Plus Jakarta Sans",
  ]);
});

test("every quick design card opens in its declared home scheme on <html> without scripts", () => {
  for (const design of quickDesigns) {
    if (design.home === undefined)
      throw new Error(`${design.id} states no home`);
    const html = pageInQuickDesign(LOOK_SAMPLE, design);
    expect(html).toContain(`<html lang="en" class="${design.home}">`);
    expect(html).not.toContain("<script");
  }
});

test("pageInQuickDesign merges the home class with an existing class attribute on <html>", () => {
  const glass = quickDesigns.find((design) => design.id === "glass");
  if (glass === undefined) throw new Error("glass quick design not found");
  const sample = LOOK_SAMPLE.replace(
    '<html lang="en">',
    '<html lang="en" class="preview">',
  );
  const html = pageInQuickDesign(sample, glass);
  expect(html).toContain('<html lang="en" class="preview light">');
  expect(html).not.toContain("<script");
});

test("pageInQuickDesign defaults to light mode when home is omitted", () => {
  const quiet = quickDesigns.find((design) => design.id === "quiet");
  if (quiet === undefined) throw new Error("quiet quick design not found");
  const html = pageInQuickDesign(LOOK_SAMPLE, { look: quiet.look });
  expect(html).toContain('<html lang="en">');
  expect(html).toContain(":root:not(.dark){");
  expect(html).toContain(".dark{");
});

test("preview samples use no CSS gradients", () => {
  const gradient = /(?:repeating-)?(?:linear|radial|conic)-gradient\(/;
  expect(LOOK_SAMPLE).not.toMatch(gradient);
  expect(STEP_SAMPLE).not.toMatch(gradient);
});
