import { type } from "arktype";
import type { JsonObject } from "@corbits-builder/schemas/plugin-settings";
import {
  SPACE_STEPS,
  ThemeTokenFile,
  type DesignNotes,
} from "@corbits-builder/schemas/theme-tokens";
import {
  atStop,
  startingValue,
  type CardOverrides,
  type Position,
  type SliderValues,
} from "../aesthetic/schema.ts";
import {
  SLIDERS,
  type Kind,
  type Look as CardLook,
} from "../aesthetic/traits.ts";
import { valuesOn, withValues, type Placed } from "./card-values.ts";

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

// sliders.json draws card corners up to 28px. No theme sets --radius above 1.25rem, so a stop
// holds its corner to that.
const ROUNDEST_PX = 20;
// A composed set's small radius sits 4px under its radius.
const SMALL_UNDER_PX = 4;
const PX_PER_REM = 16;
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

export type TokenKind =
  | "buttons"
  | "corners"
  | "status"
  | "accent"
  | "motion"
  | "spacing"
  | "typeface";

export type LookOf<K extends Kind> = Extract<CardLook, { kind: K }>;

type MotionName = LookOf<"motion">["motion"];

type Motion = {
  readonly micro: number;
  readonly standard: number;
  readonly large: number;
  readonly out: readonly number[];
};

type SchemeColors = typeof SchemeColors.infer;

type SchemeTokens = Readonly<Record<(typeof SCHEME_NAMES)[number], JsonObject>>;

// CSS sizes here hold four decimals, and 6.4 - 4 has sixteen.
function px(value: number) {
  return { $value: { value: Number(value.toFixed(4)), unit: "px" } };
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

export function lookAt<K extends TokenKind>(
  kind: K,
  position: Position,
): LookOf<K> {
  const { slider, stops } = cardOf(kind);
  const { look } = atStop(stops, position);
  if (!isKind(look, kind))
    throw new Error(`The ${slider} ${kind} card draws ${look.kind}`);
  return look;
}

export function stopOf(values: SliderValues, kind: TokenKind): Position {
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

function cornersAt(position: Position, own: string | undefined): JsonObject {
  let radius = Math.min(lookAt("corners", position).radius, ROUNDEST_PX);
  // The other corners follow a radius Builder set, unless it set them too.
  if (own !== undefined) radius = Number.parseFloat(own) || 0;
  if (own?.endsWith("rem")) radius *= PX_PER_REM;
  let lg = 0;
  if (radius > 0)
    lg = Math.max(radius, Math.min(radius + SMALL_UNDER_PX, ROUNDEST_PX));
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

/** The set before its check, so a value Builder got wrong can be named to it. */
export function composeTree(
  palette: Palette,
  pairing: Pairing,
  values?: SliderValues,
  cards?: CardOverrides,
): Placed {
  const active = values ?? startingValue(SLIDERS);
  const own = valuesOn(cards);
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
  let radius = cornersAt(stopOf(active, "corners"), own["radius.md"]);
  if (values === undefined && palette.radius !== undefined)
    radius = palette.radius;
  const composed = {
    $description: `${palette.name} colors with ${pairing.name} fonts.`,
    color,
    ...palette.surfaces,
    font: pairing.fonts,
    motion: motionAt(stopOf(active, "motion")),
    radius,
    size: {
      $type: "dimension",
      control: px(lookAt("buttons", stopOf(active, "buttons")).height),
    },
    space: spacingAt(stopOf(active, "spacing")),
  };
  return withValues(composed, own);
}

export function composeSet(
  ...parts: Parameters<typeof composeTree>
): ThemeTokenFile {
  return ThemeTokenFile.assert(composeTree(...parts).tree);
}
