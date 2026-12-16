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

test("pageInQuickDesign defaults to light mode without media queries when home is omitted", () => {
  const quiet = quickDesigns.find((design) => design.id === "quiet");
  if (quiet === undefined) throw new Error("quiet quick design not found");
  const html = pageInQuickDesign(LOOK_SAMPLE, { look: quiet.look });
  expect(html).toContain('<html lang="en">');
  expect(html).toContain(":root:not(.dark){");
  expect(html).toContain(".dark{");
  expect(html).not.toContain("prefers-color-scheme");
});

test("preview samples use no CSS gradients", () => {
  const gradient = /(?:repeating-)?(?:linear|radial|conic)-gradient\(/;
  expect(LOOK_SAMPLE).not.toMatch(gradient);
  expect(STEP_SAMPLE).not.toMatch(gradient);
});
