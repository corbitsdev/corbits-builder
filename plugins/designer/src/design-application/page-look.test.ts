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
