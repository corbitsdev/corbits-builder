import { type } from "arktype";
import {
  atStop,
  Position,
  SLIDER_IDS,
  type InspirationCard,
  type AtEachStop,
  type Axis,
  type DesignOverrides,
  type SliderId,
  type SliderValues,
} from "./schema.ts";
import sliders from "./sliders.json";

const Words = type("0 < string <= 120");
const Px = type("0 <= number <= 200");
const Percent = type("0 <= number <= 100");
const Family = type("'geometric' | 'sans' | 'serif'");

/** What a card's picture draws at one stop, by kind. */
const Look = type.or(
  { "+": "reject", kind: "'corners'", radius: Px },
  {
    "+": "reject",
    kind: "'tone'",
    voice: "'chat' | 'warm' | 'plain' | 'formal'",
    heading: "boolean",
  },
  { "+": "reject", kind: "'status'", tint: Percent, solid: "boolean" },
  { "+": "reject", kind: "'accent'", tint: Percent, bar: Percent },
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
    height: Px,
    label: Px,
    style: "'filled' | 'outlined' | 'quiet'",
  },
  { "+": "reject", kind: "'vocabulary'", sample: Words },
  { "+": "reject", kind: "'spacing'", gap: Px },
);
export type Look = typeof Look.infer;
export type Kind = Look["kind"];
/** The look of one kind of card, such as corners. */
export type LookOf<K extends Kind> = Extract<Look, { kind: K }>;

const Stop = type({ "+": "reject", title: Words, not: Words, look: Look });

/**
 * How the design takes a card: a token card sets preset CSS design tokens, and a rule card is
 * handed to the agent as a rule for the copy or the layout.
 */
const Use = type("'token' | 'rule'");
export type Use = typeof Use.infer;

const Card = type({
  "+": "reject",
  use: Use,
  stops: [Stop, Stop, Stop, Stop],
}).narrow(
  ({ stops }, ctx) =>
    stops.every((stop) => stop.look.kind === stops[0].look.kind) ||
    ctx.reject("the same kind of look at every stop"),
);

const Slider = type({
  "+": "reject",
  id: type.enumerated(...SLIDER_IDS),
  left: "0 < string <= 40",
  right: "0 < string <= 40",
  // The slider's name for assistive tech.
  label: "0 < string <= 120",
  // What each stop means for the design, under the slider.
  captions: ["string", "string", "string", "string"],
  start: Position,
  summaries: ["string", "string", "string", "string"],
  // The cards in the order the section shows them.
  cards: Card.array().exactlyLength(3),
});

const Sliders = Slider.array().narrow(
  (list, ctx) =>
    list.map((slider) => slider.id).join() === SLIDER_IDS.join() ||
    ctx.reject({ expected: `the sliders ${SLIDER_IDS.join(", ")}, in order` }),
);

/**
 * The four sliders and what the scorecard shows for each at each stop: a summary and three cards.
 * At each stop a card has a title, a "Not" line that says what the design leaves out, and the look
 * its picture draws. All of it lives in sliders.json, so rewording a card or changing a preset
 * value changes no code.
 */
export const SLIDERS = Sliders.assert(sliders);

/** The step's axes, from the same sliders the scorecard reads. */
export const AXES: readonly Axis<SliderId>[] = SLIDERS.map(
  ({ id, label, left, right, captions, start }) => ({
    id,
    label,
    left,
    right,
    captions,
    start,
  }),
);

type Side = "left" | "right";

export type Strength = "strongly" | "somewhat";

/** One computed card, keyed by its slider and kind so a comment on it outlasts a moved slider. */
export type TraitCard = {
  key: string;
  use: Use;
  title: string;
  not: string;
  look: Look;
};

/** A slider's section: which side leads, how strongly, the summary and its three cards. */
export type Section = {
  id: SliderId;
  lead: string;
  other: string;
  strength: Strength;
  position: Position;
  summary: string;
  cards: readonly TraitCard[];
};

const LEADS: AtEachStop<Side> = ["left", "left", "right", "right"];
const OTHER: Record<Side, Side> = { left: "right", right: "left" };
const STRENGTHS: AtEachStop<Strength> = [
  "strongly",
  "somewhat",
  "somewhat",
  "strongly",
];

const cardKey = (slider: SliderId, kind: Kind) => `${slider}/${kind}`;

export const inspirationKey = (card: InspirationCard) =>
  `inspiration/${card.id}`;

// A card draws one kind of look at every stop, so its key never changes.
const SLIDER_CARD_KEYS = SLIDERS.flatMap((slider) =>
  slider.cards.map(({ stops }) => cardKey(slider.id, stops[0].look.kind)),
);

/**
 * The comments on cards the scorecard still shows, with the one being written. An inspiration card
 * can leave the row, and a comment on it has no card to draw its pin: the pins after it would skip
 * a number, and the comment would still go out with the rest.
 */
export function commentsOnCards({
  inspiration,
  comments: { comments, writing },
}: DesignOverrides): DesignOverrides["comments"] {
  const keys = new Set([
    ...SLIDER_CARD_KEYS,
    ...inspiration.map(inspirationKey),
  ]);
  const shown = comments.filter((comment) => keys.has(comment.target));
  if (writing === null) return { comments: shown, writing };
  if (writing.kind === "new") {
    if (keys.has(writing.pin.target)) return { comments: shown, writing };
    return { comments: shown, writing: null };
  }
  if (shown.some((comment) => comment.id === writing.id))
    return { comments: shown, writing };
  return { comments: shown, writing: null };
}

/**
 * The scorecard's sections for the sliders where the person left them, in the sliders' order.
 * Computed from the slider values every time, never saved.
 */
export function scorecard(values: SliderValues): Section[] {
  return SLIDERS.map((slider) => {
    const position = values[slider.id];
    const lead = atStop(LEADS, position);
    return {
      id: slider.id,
      lead: slider[lead],
      other: slider[OTHER[lead]],
      strength: atStop(STRENGTHS, position),
      position,
      summary: atStop(slider.summaries, position),
      cards: slider.cards.map(({ use, stops }) => {
        const { title, not, look } = atStop(stops, position);
        return { key: cardKey(slider.id, look.kind), use, title, not, look };
      }),
    };
  });
}
