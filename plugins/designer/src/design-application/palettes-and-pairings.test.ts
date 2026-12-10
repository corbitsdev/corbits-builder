import { expect, test } from "bun:test";
import {
  fromTokenFile,
  ThemeTokenFile,
  type Scheme,
} from "@corbits-builder/schemas/theme-tokens";
import type { Position, SliderValues } from "../aesthetic/schema.ts";
import {
  composeSet,
  pairingById,
  paletteById,
  recommendedOn,
  swatchesOf,
  type Element,
  type Picks,
} from "./palettes-and-pairings.ts";
import { quickDesigns } from "./quick-designs.ts";

const CARD_TOKENS = new Set([
  "accent",
  "radius",
  "radius-control",
  "radius-sm",
  "success",
  "warning",
]);
const GLASS = paletteById("glass");

const allAt = (stop: Position): SliderValues => ({
  "friendly-authority": stop,
  "playful-serious": stop,
  "young-mature": stop,
  "mass-elite": stop,
});

function withoutCardTokens(scheme: Scheme): Scheme {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(scheme)) {
    if (!CARD_TOKENS.has(name)) kept[name] = value;
  }
  return kept;
}

test("every palette tile shows four distinct colors from its home scheme", () => {
  for (const design of quickDesigns) {
    const scheme = design.home ?? "light";
    const values = new Set(Object.values(design.look[scheme]));
    const swatches = swatchesOf(paletteById(design.id));
    expect(new Set(swatches).size).toBe(4);
    for (const color of swatches) expect(values.has(color)).toBe(true);
  }
});

test("every quick design's composed set is a valid ThemeTokenFile keeping non-card tokens", () => {
  for (const design of quickDesigns) {
    const composed = composeSet(
      paletteById(design.id),
      pairingById(design.id),
      allAt(2),
    );
    expect(ThemeTokenFile.allows(composed)).toBe(true);
    const { light, dark } = fromTokenFile(composed);
    expect(withoutCardTokens(light)).toEqual(
      withoutCardTokens(design.look.light),
    );
    expect(withoutCardTokens(dark)).toEqual(
      withoutCardTokens(design.look.dark),
    );
  }
});

test("composeSet produces valid ThemeTokenFiles whose stop 1 and stop 4 differ across card tokens", () => {
  const low = composeSet(GLASS, pairingById("console"), allAt(1));
  const high = composeSet(GLASS, pairingById("console"), allAt(4));
  expect(ThemeTokenFile.allows(low)).toBe(true);
  expect(ThemeTokenFile.allows(high)).toBe(true);
  const lowLook = fromTokenFile(low);
  const highLook = fromTokenFile(high);
  expect(low.radius).not.toEqual(high.radius);
  expect(lowLook.light["success"]).not.toBe(highLook.light["success"]);
  expect(lowLook.light["success-foreground"]).not.toBe(
    highLook.light["success-foreground"],
  );
  expect(lowLook.light["accent"]).not.toBe(highLook.light["accent"]);
  expect(low.motion).not.toEqual(high.motion);
  expect(low.space).not.toEqual(high.space);
});

test.each<[Element, Picks, string | undefined]>([
  ["pairing", { palette: "glass" }, "glass"],
  ["palette", { pairing: "console" }, "console"],
  ["pairing", { palette: "glass", pairing: "console" }, undefined],
  ["pairing", { palette: "", pairing: "console" }, undefined],
])("recommendedOn(%s, %p) -> %p", (element, picks, id) => {
  const recommended = recommendedOn(element, picks);
  expect(recommended?.id).toBe(id);
  expect(recommended?.design.id).toBe(id);
});
