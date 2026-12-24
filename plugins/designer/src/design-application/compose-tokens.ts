import { type } from "arktype";
import type { JsonObject } from "@corbits-builder/schemas/plugin-settings";
import {
  SPACE_STEPS,
  type DesignNotes,
  type ThemeTokenFile,
} from "@corbits-builder/schemas/theme-tokens";
import {
  startingValue,
  type CardOverrides,
  type Kind,
  type LookOf,
  type SliderValues,
} from "../aesthetic/schema.ts";
import { lookOf, SLIDERS } from "../aesthetic/traits.ts";

export type Palette = {
  readonly id: string;
  readonly name: string;
  readonly colors: JsonObject;
  /** The design's card shadow and panel material, the groups that go with its colors. */
  readonly surfaces: Pick<ThemeTokenFile, "shadow" | "material">;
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

// No theme sets --radius above 1.25rem, so the large radius stops there too.
const ROUNDEST_PX = 20;
// A composed set's small radius sits 4px under its radius.
const SMALL_UNDER_PX = 4;
const SCHEME_NAMES = ["light", "dark"] as const;
const STATUS_NAMES = ["success", "warning"] as const;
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

type MotionName = LookOf<"motion">["motion"];

type Motion = {
  readonly micro: number;
  readonly standard: number;
  readonly large: number;
  readonly out: readonly number[];
};

type SchemeColors = typeof SchemeColors.infer;

type SchemeTokens = Readonly<Record<(typeof SCHEME_NAMES)[number], JsonObject>>;

// Sums of the fractions a comment can set, as 6.4 - 4, leave a long decimal that no token file takes.
function px(value: number) {
  return { $value: { value: Math.round(value * 100) / 100, unit: "px" } };
}

function ms(value: number) {
  return { $value: { value, unit: "ms" } };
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

function cornersOf({ radius }: LookOf<"corners">): JsonObject {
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

// A status background is the palette's status hue at the card's tint. On a solid fill the text takes
// the card color, the surface the status text was made to read on.
function statusTokens(palette: Palette, look: LookOf<"status">): SchemeTokens {
  const schemes = schemesOf(palette);
  return {
    light: statusOf(schemes.light, look),
    dark: statusOf(schemes.dark, look),
  };
}

// The accent is the primary at the card's tint, so a 0 tint leaves the card color.
function accentTokens(
  palette: Palette,
  { tint }: LookOf<"accent">,
): SchemeTokens {
  const schemes = schemesOf(palette);
  return {
    light: { accent: tinted(schemes.light.primary, tint) },
    dark: { accent: tinted(schemes.dark.primary, tint) },
  };
}

function motionOf({ motion }: LookOf<"motion">): JsonObject {
  const { micro, standard, large, out } = MOTIONS[motion];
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

// Each step scales by the card's gap against 12px, to a whole pixel and never under 1.
function spacingOf({ gap }: LookOf<"spacing">): JsonObject {
  const space: JsonObject = { $type: "dimension" };
  for (const step of SPACE_STEPS) {
    const value = Math.round((step * SPACE_UNIT_PX * gap) / UNIT_GAP_PX);
    space[String(step)] = px(Math.max(value, 1));
  }
  return space;
}

/** A reopened look finds its saved picks by this text, so changing it loses earlier ones. */
export function describeSet(palette: Palette, pairing: Pairing): string {
  return `${palette.name} colors with ${pairing.name} fonts.`;
}

export function composeSet(
  palette: Palette,
  pairing: Pairing,
  values?: SliderValues,
  cards?: CardOverrides,
): ThemeTokenFile {
  // Cards belong to the sliders, so without sliders none has a look of its own.
  const own = values === undefined ? undefined : cards;
  const active = values ?? startingValue(SLIDERS);
  const look = <K extends Kind>(kind: K) => lookOf(kind, active, own);
  const schemes = schemesOf(palette);
  const status = statusTokens(palette, look("status"));
  const accent = accentTokens(palette, look("accent"));
  const color: JsonObject = { ...palette.colors };
  for (const scheme of SCHEME_NAMES)
    color[scheme] = {
      ...schemes[scheme],
      ...status[scheme],
      ...accent[scheme],
    };
  // Without sliders (inspiration path), keep the chosen palette's own corners.
  let radius = cornersOf(look("corners"));
  if (values === undefined && palette.radius !== undefined)
    radius = palette.radius;
  return {
    $description: describeSet(palette, pairing),
    color,
    ...palette.surfaces,
    font: pairing.fonts,
    motion: motionOf(look("motion")),
    radius,
    space: spacingOf(look("spacing")),
  };
}
