import { type } from "arktype";

/** A slider's four stops, from strongly its left side (1) to strongly its right side (4). */
export type Position = 1 | 2 | 3 | 4;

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

/** Every axis at its starting stop, which is the answer when the person moves nothing. */
export function startingValue<Id extends string>(
  axes: readonly Axis<Id>[],
): Record<Id, Position>;
export function startingValue(axes: readonly Axis[]) {
  return Object.fromEntries(axes.map((axis) => [axis.id, axis.start]));
}

/**
 * A card about this person's project in the scorecard's Also section, from something they shared,
 * said or objected to. The title says what Builder will do; from says where it came from.
 */
export const AlsoCard = type({
  "+": "reject",
  id: "0 < string <= 64",
  source: "'inspiration' | 'said' | 'objected'",
  title: "0 < string <= 120",
  from: "0 < string <= 160",
  // The words the person said or objected to, which the card's graphic quotes.
  "quote?": "0 < string <= 120",
  // Pictures the person shared, which an inspiration card's graphic shows.
  "images?": type("0 < string <= 2048").array().atMostLength(2),
});
export type AlsoCard = typeof AlsoCard.infer;

export const ScorecardInput = type({
  "+": "reject",
  positions: {
    "+": "reject",
    "friendly-authority": "1 | 2 | 3 | 4",
    "playful-serious": "1 | 2 | 3 | 4",
    "classic-modern": "1 | 2 | 3 | 4",
    "everyday-specialist": "1 | 2 | 3 | 4",
  },
  "also?": AlsoCard.array().atMostLength(4),
  // The cards that changed since the last round, by key, each marked Updated.
  "updated?": type("0 < string <= 128").array(),
  // What changed since the last round, in a sentence, which the question opens with.
  "note?": "0 < string <= 280",
});
export type ScorecardInput = typeof ScorecardInput.infer;

/** Where on a card a comment was placed, as fractions of the card's width and height. */
export const CommentPoint = type({
  "+": "reject",
  x: "0 <= number <= 1",
  y: "0 <= number <= 1",
});
export type CommentPoint = typeof CommentPoint.infer;

/** A comment on a spot of one card: its target is the card's key, its label the card's title. */
export const CardComment = type({
  "+": "reject",
  id: "0 < string <= 64",
  target: "0 < string <= 128",
  label: "0 < string <= 120",
  at: CommentPoint,
  text: "0 < string <= 1000",
});
export type CardComment = typeof CardComment.infer;

export const ScorecardOutput = type({
  "+": "reject",
  decision: "'approved' | 'changes'",
  comments: CardComment.array(),
  "message?": "0 < string <= 4000",
}).narrow(
  (output, ctx) =>
    output.decision === "approved" ||
    output.comments.length > 0 ||
    output.message !== undefined ||
    ctx.reject({
      path: ["comments"],
      expected: "at least one comment, or a message, to ask for changes",
    }),
);
export type ScorecardOutput = typeof ScorecardOutput.infer;
