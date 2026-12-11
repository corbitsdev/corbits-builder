import { type } from "arktype";
import type { JsonObject } from "@corbits-builder/schemas/plugin-settings";
import {
  designNotesOf,
  fromTokenFile,
  SPACE_STEPS,
  ThemeTokenFile,
  type DesignNotes,
  type Look,
  type Scheme,
} from "@corbits-builder/schemas/theme-tokens";
import {
  atStop,
  startingValue,
  type Position,
  type SliderValues,
} from "../aesthetic/schema.ts";
import {
  AXES,
  SLIDERS,
  type Kind,
  type Look as CardLook,
} from "../aesthetic/traits.ts";
import { quickDesigns, type QuickDesign } from "./quick-designs.ts";

type TokenFile = ThemeTokenFile;

const Families = type({ $value: "string | string[]" });
const PairingFamilies = type({
  font: { family: { heading: Families, body: Families } },
});
const ColorToken = type({
  $value: {
    colorSpace: "'srgb'",
    components: "number[]",
    "alpha?": "number",
    "hex?": "string",
  },
});
const SchemeColors = type({
  card: ColorToken,
  primary: ColorToken,
  "success-foreground": ColorToken,
  "warning-foreground": ColorToken,
});
const PaletteSchemes = type({ light: SchemeColors, dark: SchemeColors });
// sliders.json draws card corners up to 28px. No theme sets --radius above 1.25rem, so a stop
// holds its corner to that.
const ROUNDEST_PX = 20;
// A composed set's small radius sits 4px under its radius.
const SMALL_UNDER_PX = 4;
const SCHEME_NAMES = ["light", "dark"] as const;
const STATUS_NAMES = ["success", "warning"] as const;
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
// The designer has to confirm these timings: sliders.json names each motion but gives no values.
const EASE_OUT = [0.23, 1, 0.32, 1];
const EASE_IN_OUT = [0.65, 0, 0.35, 1];
const MOTIONS: Readonly<Record<MotionName, Motion>> = {
  bounce: { micro: 200, standard: 300, large: 450, out: [0.34, 1.56, 0.64, 1] },
  glide: { micro: 150, standard: 200, large: 300, out: EASE_OUT },
  nudge: { micro: 100, standard: 150, large: 200, out: EASE_OUT },
  still: { micro: 0, standard: 0, large: 0, out: EASE_OUT },
};
// The token files' space.N is N times 4px, which is the spacing card's 12px gap.
const SPACE_UNIT_PX = 4;
const UNIT_GAP_PX = 12;

export type Palette = {
  readonly id: string;
  readonly name: string;
  readonly colors: JsonObject;
  /** The design's card shadow and panel material, the groups that go with its colors. */
  readonly surfaces: Pick<TokenFile, "shadow" | "material">;
  /** The design's own corners, kept when no sliders set them. */
  readonly radius?: JsonObject;
  /** The design's own note on how it uses color. */
  readonly description: string;
  /** The scheme its tile shows, the one its design is made to be seen in first. */
  readonly home: DesignNotes["home"];
};

export type Pairing = {
  readonly id: string;
  readonly name: string;
  readonly fonts: JsonObject;
  readonly headingWeight: number;
};

type Typefaces = {
  readonly heading: string;
  readonly body: string;
  readonly names: readonly string[];
};

export type Swatches = readonly [string, string, string, string];

export type Element = "palette" | "pairing";

export type Picks = {
  readonly [Key in Element]?: string | undefined;
} & {
  readonly sliders?: SliderValues | undefined;
};

export type Recommended = {
  readonly design: QuickDesign;
  readonly id: string;
  readonly source: "design" | "sliders";
};

type TokenKind =
  | "corners"
  | "status"
  | "accent"
  | "motion"
  | "spacing"
  | "typeface";

type LookOf<K extends Kind> = Extract<CardLook, { kind: K }>;

type MotionName = LookOf<"motion">["motion"];

type Motion = {
  readonly micro: number;
  readonly standard: number;
  readonly large: number;
  readonly out: readonly number[];
};

type SchemeColors = typeof SchemeColors.infer;

type SchemeTokens = Readonly<Record<(typeof SCHEME_NAMES)[number], JsonObject>>;

const OTHER: Readonly<Record<Element, Element>> = {
  palette: "pairing",
  pairing: "palette",
};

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

function paletteCss(palette: Palette): Scheme {
  return paletteLook(palette).light;
}

function pairingCss({ name, fonts }: Pairing): Scheme {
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

function px(value: number) {
  return { $value: { value, unit: "px" } };
}

function ms(value: number) {
  return { $value: { value, unit: "ms" } };
}

function cardOf(kind: TokenKind) {
  for (const slider of SLIDERS) {
    const card = slider.cards.find(({ stops }) => stops[0].look.kind === kind);
    if (card !== undefined) return { slider: slider.id, stops: card.stops };
  }
  throw new Error(`No slider has a ${kind} card`);
}

function isKind<K extends TokenKind>(
  look: CardLook,
  kind: K,
): look is LookOf<K> {
  return look.kind === kind;
}

function lookAt<K extends TokenKind>(kind: K, position: Position): LookOf<K> {
  const { slider, stops } = cardOf(kind);
  const { look } = atStop(stops, position);
  if (!isKind(look, kind))
    throw new Error(`The ${slider} ${kind} card draws ${look.kind}`);
  return look;
}

function stopOf(values: SliderValues, kind: TokenKind): Position {
  return values[cardOf(kind).slider];
}

function schemesOf({ name, colors }: Palette) {
  const schemes = PaletteSchemes(colors);
  if (schemes instanceof type.errors)
    throw new Error(`The ${name} palette misses a color: ${schemes.summary}`);
  return schemes;
}

function tinted({ $value }: typeof ColorToken.infer, percent: number) {
  return { $value: { ...$value, alpha: percent / 100 } };
}

function statusOf(
  scheme: SchemeColors,
  { tint, solid }: LookOf<"status">,
): JsonObject {
  const tokens: JsonObject = {};
  for (const name of STATUS_NAMES) {
    tokens[name] = tinted(scheme[`${name}-foreground`], tint);
    if (solid) tokens[`${name}-foreground`] = tinted(scheme.card, 100);
  }
  return tokens;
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

function fits(css: Scheme, design: QuickDesign): boolean {
  return Object.entries(css).every(
    ([name, value]) => design.look.light[name] === value,
  );
}

function pickedCss(element: Element, { palette, pairing }: Picks) {
  if (element === "palette") {
    const picked = palettes.find(({ id }) => id === palette);
    if (picked === undefined) return undefined;
    return paletteCss(picked);
  }
  const picked = pairings.find(({ id }) => id === pairing);
  if (picked === undefined) return undefined;
  return pairingCss(picked);
}

function optionOf(element: Element, design: QuickDesign) {
  if (element === "palette")
    return palettes.find((option) => fits(paletteCss(option), design));
  return pairings.find((option) => fits(pairingCss(option), design));
}

function isSerifFont(cssValue: string): boolean {
  return (
    /(^|[,\s])serif\b/i.test(cssValue) && !/\bsans-serif\b/i.test(cssValue)
  );
}

function pairingMatchesHeading(
  design: QuickDesign,
  heading: LookOf<"typeface">["heading"],
): boolean {
  const display = design.look.light["font-display"] ?? "";
  const serif = isSerifFont(display);
  if (heading === "serif") return serif;
  return !serif;
}

function sliderPairingId(heading: LookOf<"typeface">["heading"]): string {
  if (heading === "serif") return "editorial";
  if (heading === "geometric") return "color-field";
  return "quiet";
}

function sliderPaletteId(values: SliderValues): string {
  if (values["young-mature"] >= 3) return "editorial";
  if (values["friendly-authority"] === 4 && values["playful-serious"] >= 3)
    return "console";
  if (values["playful-serious"] === 1) {
    if (values["young-mature"] === 1) return "color-field";
    return "pastel";
  }
  if (values["friendly-authority"] <= 2) {
    if (values["young-mature"] === 1) return "glass";
    return "pastel";
  }
  return "quiet";
}

function designRecommendation(
  element: Element,
  id: string,
  source: Recommended["source"],
  own: Scheme | undefined,
): Recommended | undefined {
  const design = quickDesigns.find((candidate) => candidate.id === id);
  if (design === undefined) return undefined;
  if (source !== "sliders" && own !== undefined && !fits(own, design))
    return undefined;
  const option = optionOf(element, design);
  if (option === undefined) return undefined;
  return { design, id: option.id, source };
}

// A step recommends from the other step's pick when they agree, and respects aesthetic sliders
// when present so a Modern slider never recommends a serif pairing and first-visit color steps
// still recommend a fitting palette.
export function recommendedOn(
  element: Element,
  picks: Picks,
): Recommended | undefined {
  const other = pickedCss(OTHER[element], picks);
  const own = pickedCss(element, picks);
  if (element === "pairing" && picks.sliders !== undefined) {
    const { heading } = lookAt("typeface", stopOf(picks.sliders, "typeface"));
    if (other !== undefined) {
      const fitting = quickDesigns.filter(
        (design) =>
          fits(other, design) &&
          pairingMatchesHeading(design, heading) &&
          (own === undefined || fits(own, design)),
      );
      const [design] = fitting;
      if (design !== undefined && fitting.length === 1) {
        const option = optionOf(element, design);
        if (option !== undefined)
          return { design, id: option.id, source: "design" };
      }
    }
    return designRecommendation(
      element,
      sliderPairingId(heading),
      "sliders",
      own,
    );
  }
  if (
    element === "palette" &&
    other === undefined &&
    picks.sliders !== undefined
  ) {
    return designRecommendation(
      element,
      sliderPaletteId(picks.sliders),
      "sliders",
      own,
    );
  }
  if (other === undefined) return undefined;
  const fitting = quickDesigns.filter(
    (design) => fits(other, design) && (own === undefined || fits(own, design)),
  );
  const [design] = fitting;
  if (design === undefined || fitting.length > 1) return undefined;
  const option = optionOf(element, design);
  if (option === undefined) return undefined;
  return { design, id: option.id, source: "design" };
}

function cornersAt(position: Position): JsonObject {
  const radius = Math.min(lookAt("corners", position).radius, ROUNDEST_PX);
  let lg = 0;
  if (radius > 0) lg = Math.min(radius + SMALL_UNDER_PX, ROUNDEST_PX);
  return {
    $type: "dimension",
    md: px(radius),
    sm: px(Math.max(radius - SMALL_UNDER_PX, 0)),
    lg: px(lg),
    control: px(radius),
  };
}

// A status background is its status text's hue at the stop's tint. On a solid fill the text takes
// the card color, the surface the status text was made to read on.
function statusAt(palette: Palette, position: Position): SchemeTokens {
  const schemes = schemesOf(palette);
  const look = lookAt("status", position);
  return {
    light: statusOf(schemes.light, look),
    dark: statusOf(schemes.dark, look),
  };
}

// The accent is the primary at the stop's tint, so a 0 tint leaves the card color.
function accentAt(palette: Palette, position: Position): SchemeTokens {
  const schemes = schemesOf(palette);
  const { tint } = lookAt("accent", position);
  return {
    light: { accent: tinted(schemes.light.primary, tint) },
    dark: { accent: tinted(schemes.dark.primary, tint) },
  };
}

function motionAt(position: Position): JsonObject {
  const { micro, standard, large, out } =
    MOTIONS[lookAt("motion", position).motion];
  return {
    duration: {
      $type: "duration",
      micro: ms(micro),
      standard: ms(standard),
      large: ms(large),
    },
    easing: {
      $type: "cubicBezier",
      out: { $value: [...out] },
      "in-out": { $value: [...EASE_IN_OUT] },
    },
  };
}

// Each step scales by the stop's gap against 12px, to a whole pixel and never under 1.
function spacingAt(position: Position): JsonObject {
  const { gap } = lookAt("spacing", position);
  const space: JsonObject = { $type: "dimension" };
  for (const step of SPACE_STEPS) {
    const value = Math.round((step * SPACE_UNIT_PX * gap) / UNIT_GAP_PX);
    space[String(step)] = px(Math.max(value, 1));
  }
  return space;
}

export function composeSet(
  palette: Palette,
  pairing: Pairing,
  values?: SliderValues,
): TokenFile {
  const active = values ?? startingValue(AXES);
  const schemes = schemesOf(palette);
  const status = statusAt(palette, stopOf(active, "status"));
  const accent = accentAt(palette, stopOf(active, "accent"));
  const color: JsonObject = { ...palette.colors };
  for (const scheme of SCHEME_NAMES)
    color[scheme] = {
      ...schemes[scheme],
      ...status[scheme],
      ...accent[scheme],
    };
  // Without sliders (inspiration path), keep the chosen palette's own corners.
  let radius = cornersAt(stopOf(active, "corners"));
  if (values === undefined && palette.radius !== undefined)
    radius = palette.radius;
  return {
    $description: `${palette.name} colors with ${pairing.name} fonts.`,
    color,
    ...palette.surfaces,
    font: pairing.fonts,
    motion: motionAt(stopOf(active, "motion")),
    radius,
    space: spacingAt(stopOf(active, "spacing")),
  };
}
