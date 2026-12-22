import { type, type Type } from "arktype";
import { Comments } from "@corbits-builder/plugin-ui/comments";

/** Stop 1 is strongly the left side, and stop 4 is strongly the right side. */
export type Position = 1 | 2 | 3 | 4;

// Stops from the project and sliders.json are checked at run time, not only typed.
export const Position: Type<Position> = type("1 | 2 | 3 | 4");

export const STOPS: readonly Position[] = [1, 2, 3, 4];

export type AtEachStop<T> = readonly [T, T, T, T];

export function atStop<T>(values: AtEachStop<T>, position: Position): T {
  switch (position) {
    case 1:
      return values[0];
    case 2:
      return values[1];
    case 3:
      return values[2];
    case 4:
      return values[3];
  }
}

export type Axis<Id extends string = string> = {
  id: Id;
  label: string;
  left: string;
  right: string;
  captions: readonly [string, string, string, string];
  start: Position;
};

// The step and the scorecard show the sliders in this order.
export const SLIDER_IDS = [
  "friendly-authority",
  "playful-serious",
  "young-mature",
  "mass-elite",
] as const;
export type SliderId = (typeof SLIDER_IDS)[number];

export type SliderValues = Record<SliderId, Position>;

export const SliderValues: Type<SliderValues> = type({
  "+": "reject",
  "friendly-authority": Position,
  "playful-serious": Position,
  "young-mature": Position,
  "mass-elite": Position,
});

export const MAX_NOTES_LENGTH = 2000;
const Notes = type.string.atLeastLength(1).atMostLength(MAX_NOTES_LENGTH);

export const DesignSliders = type({
  "+": "reject",
  values: SliderValues,
  "notes?": Notes,
});
export type DesignSliders = typeof DesignSliders.infer;

const ImageSource = type("0 < string <= 2048").or(/^data:image\//);
const MaterialNames = type("0 < string <= 255")
  .array()
  .atLeastLength(1)
  .atMostLength(2);

const inspirationCard = {
  "+": "reject",
  id: "0 < string <= 64",
  title: "0 < string <= 120",
  "from?": "0 < string <= 160",
} as const;

// Each source has its own shape, so a card never quotes the title from Builder back at the person.
export const InspirationCard = type({
  ...inspirationCard,
  source: "'inspiration'",
  // Left out when no picture came through; an empty list would draw an empty card.
  "images?": ImageSource.array().atLeastLength(1).atMostLength(2),
  "materialNames?": MaterialNames,
})
  .or({ ...inspirationCard, source: "'said'", quote: "0 < string <= 120" })
  .or({ ...inspirationCard, source: "'objected'", quote: "0 < string <= 120" });
export type InspirationCard = typeof InspirationCard.infer;

export const InspirationCards = InspirationCard.array()
  .atMostLength(4)
  .narrow(
    (cards, ctx) =>
      new Set(cards.map((card) => card.id)).size === cards.length ||
      ctx.reject({ expected: "inspiration cards with different ids" }),
  );
export type InspirationCards = typeof InspirationCards.infer;

export const InspirationInputCard = type({
  ...inspirationCard,
  source: "'inspiration'",
  "materialNames?": MaterialNames,
})
  .or({ ...inspirationCard, source: "'said'", quote: "0 < string <= 120" })
  .or({ ...inspirationCard, source: "'objected'", quote: "0 < string <= 120" });
export type InspirationInputCard = typeof InspirationInputCard.infer;

export const InspirationInputCards = InspirationInputCard.array()
  .atMostLength(4)
  .narrow(
    (cards, ctx) =>
      new Set(cards.map((card) => card.id)).size === cards.length ||
      ctx.reject({ expected: "inspiration cards with different ids" }),
  );
export type InspirationInputCards = typeof InspirationInputCards.infer;

const Family = type("'geometric' | 'sans' | 'serif'");

/**
 * How one card looks. sliders.json holds a preset at each stop, and a comment can set any other
 * value in these ranges, which the coordinator is told. They keep a picture inside its card and the
 * app usable: no theme sets --radius above 1.25rem, and status or accent text would fade into a
 * stronger tint of its own hue.
 */
export const Look = type.or(
  { "+": "reject", kind: "'corners'", radius: "0 <= number <= 20" },
  {
    "+": "reject",
    kind: "'tone'",
    voice: "'chat' | 'warm' | 'plain' | 'formal'",
    heading: "boolean",
  },
  {
    "+": "reject",
    kind: "'status'",
    tint: "0 <= number <= 28",
    solid: "false",
  },
  { "+": "reject", kind: "'status'", tint: "100", solid: "true" },
  {
    "+": "reject",
    kind: "'accent'",
    tint: "0 <= number <= 36",
    bar: "0 <= number <= 100",
  },
  {
    "+": "reject",
    kind: "'empty-states'",
    scene: "'lively-shapes' | 'shapes' | 'icon' | 'text'",
  },
  {
    "+": "reject",
    kind: "'motion'",
    motion: "'bounce' | 'glide' | 'nudge' | 'still'",
  },
  { "+": "reject", kind: "'typeface'", heading: Family, body: Family },
  {
    "+": "reject",
    kind: "'layout'",
    layout: "'uneven' | 'grid' | 'columns' | 'column'",
    blocks: "0 <= number.integer <= 6",
  },
  {
    "+": "reject",
    kind: "'decoration'",
    decoration: "'glow' | 'gradient' | 'rule' | 'none'",
  },
  {
    "+": "reject",
    kind: "'buttons'",
    height: "28 <= number <= 64",
    label: "11 <= number <= 22",
    style: "'filled' | 'outlined' | 'quiet'",
  },
  { "+": "reject", kind: "'vocabulary'", sample: "0 < string <= 40" },
  { "+": "reject", kind: "'spacing'", gap: "2 <= number <= 24" },
);
export type Look = typeof Look.infer;
export type Kind = Look["kind"];
export type LookOf<K extends Kind> = Extract<Look, { kind: K }>;

/** One slider card's own look and words, keyed by the card's comment target. */
export const CardOverrides = type({
  "[string]": {
    "+": "reject",
    "look?": Look,
    "title?": "0 < string <= 120",
    "not?": "0 < string <= 120",
  },
});
export type CardOverrides = typeof CardOverrides.infer;

// A comment targets an inspiration card by its id, so two cards with one id would share their comments.
export const DesignOverrides = type({
  "+": "reject",
  inspiration: InspirationCards,
  comments: Comments,
  "cardOverrides?": CardOverrides,
  "notes?": Notes,
}).onDeepUndeclaredKey("reject");
export type DesignOverrides = typeof DesignOverrides.infer;

/** The answer when the person moves nothing. */
export function startingValue<Id extends string>(
  axes: readonly Axis<Id>[],
): Record<Id, Position>;
export function startingValue(axes: readonly Axis[]) {
  return Object.fromEntries(axes.map((axis) => [axis.id, axis.start]));
}
