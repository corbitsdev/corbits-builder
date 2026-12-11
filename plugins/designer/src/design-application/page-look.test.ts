import { expect, test } from "bun:test";
import { GUIDED_START } from "./guided.ts";
import { LOOK_SAMPLE, STEP_SAMPLE } from "./look-sample.ts";
import { lookOf } from "./looks.ts";
import { pageInQuickDesign } from "./page-look.ts";
import { pairings, palettes } from "./palettes-and-pairings.ts";
import { quickDesigns } from "./quick-designs.ts";

test("the step sample draws every token a guided step can change", () => {
  for (const palette of palettes)
    for (const pairing of pairings) {
      const look = lookOf({
        ...GUIDED_START,
        palette: palette.id,
        pairing: pairing.id,
      });
      if (look === undefined) throw new Error(`${palette.id} draws no look`);
      for (const token of Object.keys(look.light))
        expect(STEP_SAMPLE).toMatch(new RegExp(`var\\(--${token}[,)]`));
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

test("every quick design card opens in its declared home scheme", () => {
  for (const design of quickDesigns) {
    if (design.home === undefined)
      throw new Error(`${design.id} states no home`);
    expect(pageInQuickDesign(LOOK_SAMPLE, design)).toContain(
      `classList.add("${design.home}")</script></head>`,
    );
  }
});

test("preview samples use no CSS gradients", () => {
  const gradient = /(?:repeating-)?(?:linear|radial|conic)-gradient\(/;
  expect(LOOK_SAMPLE).not.toMatch(gradient);
  expect(STEP_SAMPLE).not.toMatch(gradient);
});
