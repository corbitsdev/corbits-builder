import { type } from "arktype";
import type { JsonObject } from "@corbits-builder/schemas/plugin-settings";
import { JsonObject as JsonTree } from "@corbits-builder/schemas/plugin-settings";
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
  cardKey,
  SLIDERS,
  type Kind,
  type Look as CardLook,
} from "../aesthetic/traits.ts";
import {
  fontNames,
  isSeeThrough,
  valuesOn,
  withValues,
  type Placed,
} from "./card-values.ts";
import { textOn } from "./contrast.ts";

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
  foreground: ColorToken,
  primary: ColorToken,
  "success-foreground": ColorToken,
  "warning-foreground": ColorToken,
});
const FillColors = SchemeColors.pick("card", "foreground", "primary").and({
  accent: ColorToken,
  "primary-foreground": ColorToken,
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

/** The stop a card draws from: its slider's, or the one it was on when a comment changed it. */
export function stopOf(
  values: SliderValues,
  kind: TokenKind,
  cards: CardOverrides = {},
): Position {
  const { slider } = cardOf(kind);
  return cards[cardKey(slider, kind)]?.stop ?? values[slider];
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
  own: (name: string) => string | undefined,
): JsonObject {
  const tokens: JsonObject = {};
  for (const name of STATUS_NAMES) {
    tokens[name] = tinted(scheme[`${name}-foreground`], tint);
    if (solid && !isSeeThrough(own(name)))
      tokens[`${name}-foreground`] = tinted(scheme.card, 100);
  }
  return tokens;
}

// A size Builder set, in pixels, or the stop's own.
function pxOr(own: string | undefined, preset: number): number {
  if (own === undefined) return preset;
  const size = Number.parseFloat(own) || 0;
  return own.endsWith("rem") ? size * PX_PER_REM : size;
}

function cornersAt(position: Position, own: string | undefined): JsonObject {
  const preset = Math.min(lookAt("corners", position).radius, ROUNDEST_PX);
  // The other corners follow a radius Builder set, unless it set them too.
  const radius = pxOr(own, preset);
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
// the card color, the surface the status text was made to read on. Over a see-through color Builder
// set, the card color would vanish, so the text keeps its own.
function statusAt(
  palette: Palette,
  position: Position,
  own: Readonly<Record<string, string>>,
): SchemeTokens {
  const schemes = schemesOf(palette);
  const look = lookAt("status", position);
  return {
    light: statusOf(schemes.light, look, (name) => own[`color.light.${name}`]),
    dark: statusOf(schemes.dark, look, (name) => own[`color.dark.${name}`]),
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

// The usual text reads on every fill Builder ships, but not on every color a comment can ask for: a
// solid accent, or a button as light as its words.
function withReadableText(
  { tree, ...faults }: Placed,
  own: Readonly<Record<string, string>>,
): Placed {
  const color: JsonObject = { ...JsonTree.assert(tree["color"]) };
  for (const scheme of SCHEME_NAMES) {
    const isOwn = (name: string) =>
      own[`color.${scheme}.${name}`] !== undefined;
    const tokens = { ...JsonTree.assert(color[scheme]) };
    // Color field's button has a color of its own, which would hide the one a comment asked for.
    if (isOwn("primary")) {
      delete tokens["field-action"];
      delete tokens["on-field-action"];
    }
    const colors = FillColors.assert(tokens);
    const card = colors.card.$value;
    const foreground = colors.foreground.$value;
    const text: JsonObject = {};
    if (!isOwn("accent-foreground")) {
      const inks = { usual: foreground, other: card, card };
      const $value = textOn(colors.accent.$value, inks);
      // Held only where it differs: elsewhere it is the foreground, which needs no token.
      if ($value !== foreground) text["accent-foreground"] = { $value };
    }
    // A palette's own button stays as it was designed.
    if (isOwn("primary") && !isOwn("primary-foreground")) {
      const usual = colors["primary-foreground"].$value;
      const $value = textOn(colors.primary.$value, {
        usual,
        other: foreground,
        card,
      });
      text["primary-foreground"] = { $value };
    }
    color[scheme] = { ...tokens, ...text };
  }
  return { tree: { ...tree, color }, ...faults };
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

// Each step scales by the gap against 12px, to a whole pixel and never under 1. A gap Builder set
// moves the other steps too, unless it set them as well.
function spacingAt(position: Position, own: string | undefined): JsonObject {
  const gap = pxOr(own, lookAt("spacing", position).gap);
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
  const status = statusAt(palette, stopOf(active, "status", cards), own);
  const accent = accentAt(palette, stopOf(active, "accent", cards));
  const color: JsonObject = { ...palette.colors };
  for (const scheme of SCHEME_NAMES)
    color[scheme] = {
      ...schemes[scheme],
      ...status[scheme],
      ...accent[scheme],
      // Held only where a comment sets it: elsewhere it is the foreground, which needs no token.
      ...(own[`color.${scheme}.accent-foreground`] !== undefined && {
        "accent-foreground": schemes[scheme].foreground,
      }),
    };
  // Without sliders (inspiration path), keep the chosen palette's own corners.
  let radius = cornersAt(stopOf(active, "corners", cards), own["radius.md"]);
  if (values === undefined && palette.radius !== undefined)
    radius = palette.radius;
  const composed = {
    $description: `${palette.name} colors with ${fontNames(pairing.name, cards)} fonts.`,
    color,
    ...palette.surfaces,
    font: pairing.fonts,
    motion: motionAt(stopOf(active, "motion", cards)),
    radius,
    size: {
      $type: "dimension",
      control: px(lookAt("buttons", stopOf(active, "buttons", cards)).height),
    },
    space: spacingAt(stopOf(active, "spacing", cards), own["space.3"]),
  };
  return withReadableText(withValues(composed, own), own);
}

export function composeSet(
  ...parts: Parameters<typeof composeTree>
): ThemeTokenFile {
  return ThemeTokenFile.assert(composeTree(...parts).tree);
}
