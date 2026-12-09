import {
  fromTokenFile,
  ThemeTokenFile,
  type Scheme,
} from "@corbits-builder/schemas/theme-tokens";
import { atStop, type Position, type SliderId } from "../aesthetic/schema.ts";
import { SLIDERS } from "../aesthetic/traits.ts";
import { quickDesignById } from "./quick-designs.ts";

export type TokenFile = ThemeTokenFile;
type FileScheme = TokenFile["light"];
type FileToken = FileScheme[string];

/** The slider whose corners card sets a composed set's corners. */
export const CORNER_SLIDER: SliderId = "friendly-authority";

const COLOR_TYPE = "color";
const FONT_TYPE = "fontFamily";
// sliders.json draws a card's corner up to 28px, past every theme's --radius (the roundest,
// friendly, sets 1.25rem), so a stop's corner is held to that.
const ROUNDEST_PX = 20;
// Every quick design's token file sets its small radius 4px under its radius.
const SMALL_UNDER_PX = 4;

export type Palette = {
  readonly id: string;
  readonly name: string;
  /** The quick design whose token file holds the palette's values. */
  readonly design: string;
  /** Every color token of that design; corners and fonts come from the other steps. */
  readonly tokens: {
    readonly light: FileScheme;
    readonly dark: FileScheme | undefined;
  };
};

export type Pairing = {
  readonly id: string;
  readonly name: string;
  /** The quick design whose token file holds the pairing's fonts. */
  readonly design: string;
  /** The heading and body font tokens. */
  readonly tokens: FileScheme;
  /** The heading's weight on the pairing's card, which no token carries. */
  readonly headingWeight: number;
};

/** A pairing's fonts as its card sets them: CSS stacks, and the first family of each by name. */
export type Typefaces = {
  readonly heading: string;
  readonly body: string;
  readonly names: readonly string[];
};

type Swatches = readonly [string, string, string, string];

const cornerCard = SLIDERS.find(({ id }) => id === CORNER_SLIDER)?.cards.find(
  ({ stops }) => stops[0].look.kind === "corners",
);

function tokenFileOf(designId: string): TokenFile {
  const design = quickDesignById(designId);
  if (design === undefined) throw new Error(`No quick design ${designId}`);
  return ThemeTokenFile.assert(design.tokens);
}

function tokensOfType(scheme: FileScheme, $type: string): FileScheme {
  const kept: FileScheme = {};
  for (const [name, token] of Object.entries(scheme))
    if (token.$type === $type) kept[name] = token;
  return kept;
}

function palette(id: string, name: string, design: string): Palette {
  const file = tokenFileOf(design);
  let dark: FileScheme | undefined;
  if (file.dark !== undefined) dark = tokensOfType(file.dark, COLOR_TYPE);
  return {
    id,
    name,
    design,
    tokens: { light: tokensOfType(file.light, COLOR_TYPE), dark },
  };
}

function pairing(
  id: string,
  name: string,
  design: string,
  headingWeight: number,
): Pairing {
  return {
    id,
    name,
    design,
    tokens: tokensOfType(tokenFileOf(design).light, FONT_TYPE),
    headingWeight,
  };
}

// One scheme's tokens as the CSS values a page reads.
function cssOf(name: string, scheme: FileScheme) {
  return fromTokenFile({ $description: name, light: scheme }).light;
}

function valueOf(css: Scheme, token: string): string {
  const value = css[token];
  if (value === undefined) throw new Error(`No ${token} token`);
  return value;
}

function firstFamily(token: FileToken | undefined): string {
  if (token === undefined || token.$type !== FONT_TYPE)
    throw new Error("A pairing sets a heading and a body font");
  const [first] = [token.$value].flat();
  if (first === undefined) throw new Error("A font token names no family");
  return first;
}

function px(value: number): FileToken {
  return { $type: "dimension", $value: { value, unit: "px" } };
}

function sliderRadius(position: Position): number {
  if (cornerCard === undefined)
    throw new Error(`The ${CORNER_SLIDER} slider has no corners card`);
  const { look } = atStop(cornerCard.stops, position);
  if (look.kind !== "corners")
    throw new Error(`The ${CORNER_SLIDER} corners card draws ${look.kind}`);
  return look.radius;
}

/** The color theme step's palettes, in the order it shows them. */
export const palettes: readonly Palette[] = [
  palette("linen", "Linen", "corner-bakery"),
  palette("harbour", "Harbor", "clean-counter"),
  palette("sage", "Sage", "market-stall"),
  palette("plum", "Plum", "berry-tart"),
  palette("night", "Night", "early-shift"),
];

/** The typography step's heading and body font pairings, in the order it shows them. */
export const pairings: readonly Pairing[] = [
  pairing("warm-classic", "Warm classic", "corner-bakery", 600),
  pairing("clean", "Clean", "clean-counter", 600),
  pairing("rounded", "Rounded", "market-stall", 800),
  pairing("editorial", "Editorial", "berry-tart", 700),
  pairing("technical", "Technical", "flour-and-ink", 700),
];

/** A palette's card swatches, from its light scheme: page, sidebar, action and text. */
export function swatchesOf(palette: Palette): Swatches {
  const css = cssOf(palette.name, palette.tokens.light);
  return [
    valueOf(css, "background"),
    valueOf(css, "nav"),
    valueOf(css, "primary"),
    valueOf(css, "foreground"),
  ];
}

export function typefacesOf(pairing: Pairing): Typefaces {
  const css = cssOf(pairing.name, pairing.tokens);
  const names = new Set([
    firstFamily(pairing.tokens["font-display"]),
    firstFamily(pairing.tokens["font-sans"]),
  ]);
  return {
    heading: valueOf(css, "font-display"),
    body: valueOf(css, "font-sans"),
    names: [...names],
  };
}

/** The palette whose id the answer's schema admitted. */
export function paletteById(id: string): Palette {
  const found = palettes.find((palette) => palette.id === id);
  if (found === undefined) throw new Error(`No palette ${id}`);
  return found;
}

/** The pairing whose id the answer's schema admitted. */
export function pairingById(id: string): Pairing {
  const found = pairings.find((pairing) => pairing.id === id);
  if (found === undefined) throw new Error(`No pairing ${id}`);
  return found;
}

/**
 * The corner tokens at a stop of the Friendly or Authority slider: the radius its corners card
 * draws, held to the themes' scale, and the small radius under it as every token file sets it.
 */
export function cornersAt(position: Position): FileScheme {
  const radius = Math.min(sliderRadius(position), ROUNDEST_PX);
  return {
    radius: px(radius),
    "radius-sm": px(Math.max(radius - SMALL_UNDER_PX, 0)),
  };
}

/** One W3C Design Tokens file: the palette's colors with the corners and the pairing's fonts. */
export function composeSet(
  palette: Palette,
  pairing: Pairing,
  corners: FileScheme,
): TokenFile {
  const $description = `${palette.name} colors with ${pairing.name} fonts.`;
  const light = { ...palette.tokens.light, ...corners, ...pairing.tokens };
  if (palette.tokens.dark === undefined) return { $description, light };
  return {
    $description,
    light,
    dark: { ...palette.tokens.dark, ...corners, ...pairing.tokens },
  };
}
