import { expect, test } from "bun:test";
import {
  fromTokenFile,
  ThemeTokenFile,
} from "@corbits-builder/schemas/theme-tokens";
import {
  composeSet,
  cornersAt,
  pairingById,
  pairings,
  paletteById,
  palettes,
} from "./palettes-and-pairings.ts";
import { quickDesignById } from "./quick-designs.ts";

// Flour and ink's black and white is no palette, so it is not here.
const QUICK_DESIGN_PARTS = [
  ["corner-bakery", "linen", "warm-classic"],
  ["clean-counter", "harbour", "clean"],
  ["market-stall", "sage", "rounded"],
  ["early-shift", "night", "clean"],
  ["berry-tart", "plum", "editorial"],
] as const;

const CROSSED = [
  {
    palette: "linen",
    pairing: "technical",
    schemes: ["light"],
    primary: "#b4613f",
    heading: '"Space Grotesk", system-ui, sans-serif',
    body: '"IBM Plex Sans", system-ui, sans-serif',
  },
  {
    palette: "night",
    pairing: "editorial",
    // Night's file sets a dark scheme too, so the pairing must reach it.
    schemes: ["light", "dark"],
    primary: "#7fb0e6",
    heading: '"Playfair Display", Georgia, serif',
    body: '"Source Serif 4", Georgia, serif',
  },
] as const;

// The Friendly or Authority slider's stops as the themes' radius and small radius.
const CORNERS = [
  [1, "20px", "16px"],
  [2, "16px", "12px"],
  [3, "10px", "6px"],
  [4, "6px", "2px"],
] as const;

// A quick design's own corners, as its token file sets them.
function cornersOf(designId: string) {
  const design = quickDesignById(designId);
  if (design === undefined) throw new Error(`No quick design ${designId}`);
  const { light } = ThemeTokenFile.assert(design.tokens);
  const corners: typeof light = {};
  for (const [name, token] of Object.entries(light))
    if (token.$type === "dimension") corners[name] = token;
  return corners;
}

test.each([
  ["palettes", palettes.map(({ id }) => id)],
  ["pairings", pairings.map(({ id }) => id)],
])("there are five %s with unique ids", (_, ids) => {
  expect(ids).toHaveLength(5);
  expect(new Set(ids).size).toBe(ids.length);
});

test.each(
  palettes.flatMap((palette) =>
    pairings.map((pairing) => [palette.id, pairing.id]),
  ),
)(
  "the %s palette with the %s pairing reads as a look with colors and fonts",
  (paletteId, pairingId) => {
    const { light } = fromTokenFile(
      composeSet(paletteById(paletteId), pairingById(pairingId), cornersAt(1)),
    );
    expect(light).toHaveProperty("primary");
    expect(light).toHaveProperty("font-display");
    expect(light).toHaveProperty("font-sans");
  },
);

test.each(QUICK_DESIGN_PARTS)(
  "the %s quick design is the %s palette with the %s pairing and its own corners",
  (designId, paletteId, pairingId) => {
    const design = quickDesignById(designId);
    if (design === undefined) throw new Error(`No quick design ${designId}`);
    expect(
      fromTokenFile(
        composeSet(
          paletteById(paletteId),
          pairingById(pairingId),
          cornersOf(designId),
        ),
      ),
    ).toEqual(design.look);
  },
);

test.each(CROSSED)(
  "the $palette palette with the $pairing pairing keeps the palette's primary and the pairing's fonts",
  ({ palette, pairing, schemes, primary, heading, body }) => {
    const look = fromTokenFile(
      composeSet(paletteById(palette), pairingById(pairing), cornersAt(1)),
    );
    for (const scheme of schemes) {
      expect(look[scheme]).toMatchObject({
        primary,
        "font-display": heading,
        "font-sans": body,
      });
    }
  },
);

test.each(
  CORNERS.flatMap((corner) => palettes.map((palette) => [...corner, palette])),
)(
  "stop %d sets radius %s and small radius %s in every scheme of %o",
  (stop, radius, small, palette) => {
    const look = fromTokenFile(
      composeSet(palette, pairingById("clean"), cornersAt(stop)),
    );
    expect(look.light).toMatchObject({ radius, "radius-sm": small });
    if (palette.tokens.dark !== undefined)
      expect(look.dark).toMatchObject({ radius, "radius-sm": small });
  },
);
