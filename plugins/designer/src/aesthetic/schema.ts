import { type, type Type } from "arktype";
import { Comments } from "@corbits-builder/plugin-ui/comments";

/** A slider's four stops, from strongly its left side (1) to strongly its right side (4). */
export type Position = 1 | 2 | 3 | 4;

// A stop read back from the project or from sliders.json is checked, not only typed.
export const Position: Type<Position> = type("1 | 2 | 3 | 4");

export const STOPS: readonly Position[] = [1, 2, 3, 4];

/** One value for each stop, from 1 to 4. */
export type AtEachStop<T> = readonly [T, T, T, T];

export const atStop = <T>(values: AtEachStop<T>, position: Position) =>
  values[position - 1]!;

/**
 * One slider's words: its name for assistive tech, its two sides and what each stop means for the
 * design, from 1 to 4.
 */
export type Axis<Id extends string = string> = {
  id: Id;
  label: string;
  left: string;
  right: string;
  captions: readonly [string, string, string, string];
  start: Position;
};

/**
 * The four sliders in the order the step and the scorecard show them: Friendly to Authority,
 * Playful to Serious, Young and innovative to Mature and classic, Mass appeal to Elite.
 */
export const SLIDER_IDS = [
  "friendly-authority",
  "playful-serious",
  "young-mature",
  "mass-elite",
] as const;
export type SliderId = (typeof SLIDER_IDS)[number];

/** Where the person left each slider: the aesthetic step's value, as `design.sliders` keeps it. */
export type SliderValues = Record<SliderId, Position>;

export const SliderValues: Type<SliderValues> = type({
  "+": "reject",
  "friendly-authority": Position,
  "playful-serious": Position,
  "young-mature": Position,
  "mass-elite": Position,
});

/** The `design.sliders` project value: the four slider values and the notes typed beside them. */
export const DesignSliders = type({
  "+": "reject",
  values: SliderValues,
  "notes?": "0 < string <= 2000",
});
export type DesignSliders = typeof DesignSliders.infer;

const inspirationCard = {
  "+": "reject",
  id: "0 < string <= 64",
  // What Builder will do, in its own words.
  title: "0 < string <= 120",
  from: "0 < string <= 160",
} as const;

/**
 * A card in the scorecard's inspiration row, from something the person shared, said or objected to.
 * Only what they said or objected to has their words to quote, and only what they shared has
 * pictures, so a card can never quote Builder's own title back at them.
 */
export const InspirationCard = type({
  ...inspirationCard,
  source: "'inspiration'",
  // Left out when no picture came through; an empty list would draw an empty card.
  "images?": type("0 < string <= 2048")
    .array()
    .atLeastLength(1)
    .atMostLength(2),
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

/**
 * The `design.overrides` project value: the inspiration row, and the comments placed on the
 * scorecard's cards, each targeting a card's key, with the one still being written. A comment
 * targets an inspiration card by its id, so two cards with one id would share their comments.
 */
export const DesignOverrides = type({
  "+": "reject",
  inspiration: InspirationCards,
  comments: Comments,
}).onDeepUndeclaredKey("reject");
export type DesignOverrides = typeof DesignOverrides.infer;

/** Every axis at its starting stop, which is the answer when the person moves nothing. */
export function startingValue<Id extends string>(
  axes: readonly Axis<Id>[],
): Record<Id, Position>;
export function startingValue(axes: readonly Axis[]) {
  return Object.fromEntries(axes.map((axis) => [axis.id, axis.start]));
}
