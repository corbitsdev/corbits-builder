import { type } from "arktype";
import {
  designNotesOf,
  fromTokenFile,
  ThemeTokenFile,
  type Look,
  type Scheme,
} from "@corbits-builder/schemas/theme-tokens";
import type { Pairing, Palette } from "./compose-tokens.ts";
import { quickDesigns, type QuickDesign } from "./quick-designs.ts";

export { composeSet, type Pairing, type Palette } from "./compose-tokens.ts";

const Families = type({ $value: "string | string[]" });
const PairingFamilies = type({
  font: { family: { heading: Families, body: Families } },
});
const SWATCH_ORDER = [
  "background",
  "nav",
  "card",
  "primary",
  "muted-foreground",
  "success-foreground",
  "warning-foreground",
  "foreground",
] as const;

type Typefaces = {
  readonly heading: string;
  readonly body: string;
  readonly names: readonly string[];
};

export type Swatches = readonly [string, string, string, string];

export const palettes: readonly Palette[] = quickDesigns.map(paletteOf);

export const pairings: readonly Pairing[] = quickDesigns.map(pairingOf);

// The colors every palette sets. What a design sets beyond them is what tells it apart.
const CORE_COLORS = new Set(
  palettes
    .flatMap((palette) => Object.keys(paletteCss(palette)))
    .filter((name) =>
      palettes.every((palette) => paletteCss(palette)[name] !== undefined),
    ),
);

function paletteOf({ id, name, tokens }: QuickDesign): Palette {
  const file = ThemeTokenFile.assert(tokens);
  const notes = designNotesOf(file);
  if (file.color === undefined || notes === undefined)
    throw new Error(`The ${name} design has no colors or no notes`);
  const surfaces: Palette["surfaces"] = {};
  if (file.shadow !== undefined) surfaces.shadow = file.shadow;
  if (file.material !== undefined) surfaces.material = file.material;
  const palette: Palette = {
    id,
    name,
    colors: file.color,
    surfaces,
    description: notes.layout.color,
    home: notes.home,
  };
  if (file.radius !== undefined) return { ...palette, radius: file.radius };
  return palette;
}

function pairingOf({ id, name, tokens, look }: QuickDesign): Pairing {
  const { font } = ThemeTokenFile.assert(tokens);
  const weight = look.light["font-weight-heading"];
  if (font === undefined || weight === undefined)
    throw new Error(`The ${name} design has no fonts or no heading weight`);
  return { id, name, fonts: font, headingWeight: Number(weight) };
}

function paletteLook({ name, colors }: Palette): Look {
  return fromTokenFile({ $description: name, color: colors });
}

export function paletteCss(palette: Palette): Scheme {
  return paletteLook(palette).light;
}

export function pairingCss({ name, fonts }: Pairing): Scheme {
  return fromTokenFile({ $description: name, font: fonts }).light;
}

function valueOf(css: Scheme, token: string): string {
  const value = css[token];
  if (value === undefined) throw new Error(`No ${token} token`);
  return value;
}

function firstFamily({ $value }: typeof Families.infer): string {
  const [first] = [$value].flat();
  if (first === undefined) throw new Error("A font token names no family");
  return first;
}

export function swatchesOf(palette: Palette): Swatches {
  const css = paletteLook(palette)[palette.home];
  const extras = Object.keys(css).filter((name) => !CORE_COLORS.has(name));
  const candidates = [
    "background",
    "nav",
    "primary",
    ...extras,
    ...SWATCH_ORDER,
  ];
  const picked: string[] = [];
  for (const name of candidates) {
    const value = css[name];
    if (value === undefined || picked.includes(value)) continue;
    picked.push(value);
    if (picked.length === 4) break;
  }
  while (picked.length < 4) picked.push(valueOf(css, "foreground"));
  const [a, b, c, d] = picked;
  if (a === undefined || b === undefined || c === undefined || d === undefined)
    throw new Error(`The ${palette.name} palette has fewer than four colors`);
  return [a, b, c, d];
}

export function typefacesOf(pairing: Pairing): Typefaces {
  const css = pairingCss(pairing);
  const { family } = PairingFamilies.assert({ font: pairing.fonts }).font;
  const names = new Set([
    firstFamily(family.heading),
    firstFamily(family.body),
  ]);
  return {
    heading: valueOf(css, "font-display"),
    body: valueOf(css, "font-sans"),
    names: [...names],
  };
}

export function paletteById(id: string): Palette {
  const found = palettes.find((palette) => palette.id === id);
  if (found === undefined) throw new Error(`No palette ${id}`);
  return found;
}

export function pairingById(id: string): Pairing {
  const found = pairings.find((pairing) => pairing.id === id);
  if (found === undefined) throw new Error(`No pairing ${id}`);
  return found;
}
