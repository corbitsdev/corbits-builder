import { type } from "arktype";
import {
  atStop,
  Look,
  Position,
  SLIDER_IDS,
  type InspirationCard,
  type AtEachStop,
  type CardOverrides,
  type DesignOverrides,
  type Kind,
  type LookOf,
  type SliderId,
  type SliderValues,
} from "./schema.ts";
import sliders from "./sliders.json";

const Words = type("0 < string <= 120");

const Stop = type({ "+": "reject", title: Words, not: Words, look: Look });

const Card = type({
  "+": "reject",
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
  captions: ["string", "string", "string", "string"],
  start: Position,
  summaries: ["string", "string", "string", "string"],
  cards: Card.array().exactlyLength(3),
});

const Sliders = Slider.array().narrow(
  (list, ctx) =>
    list.map((slider) => slider.id).join() === SLIDER_IDS.join() ||
    ctx.reject({ expected: `the sliders ${SLIDER_IDS.join(", ")}, in order` }),
);

// All wording and preset values live in sliders.json, so changing them changes no code.
export const SLIDERS = Sliders.assert(sliders);

type Side = "left" | "right";

export type Strength = "strongly" | "somewhat";

/** The key holds no stop, so a comment on the card outlasts a moved slider. */
export type TraitCard = {
  key: string;
  title: string;
  not: string;
  look: Look;
};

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

export const cardKey = (slider: SliderId, kind: Kind) => `${slider}/${kind}`;

export const inspirationKey = (card: InspirationCard) =>
  `inspiration/${card.id}`;

// A card draws one kind of look at every stop, so its key never changes.
export const SLIDER_CARD_KEYS = SLIDERS.flatMap((slider) =>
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
export function scorecard(values: SliderValues, overrides: CardOverrides = {}) {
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
      cards: slider.cards.map(({ stops }) => {
        const key = cardKey(slider.id, stops[0].look.kind);
        return { key, ...atStop(stops, position), ...overrides[key] };
      }),
    };
  });
}

/**
 * How one card looks: its own look when a comment gave it one, else its slider's preset. The
 * pictures and the design tokens both read the scorecard, so they cannot disagree.
 */
export function lookOf<K extends Kind>(
  kind: K,
  values: SliderValues,
  overrides?: CardOverrides,
): LookOf<K> {
  const isKind = (look: Look): look is LookOf<K> => look.kind === kind;
  for (const { cards } of scorecard(values, overrides))
    for (const { look } of cards) if (isKind(look)) return look;
  throw new Error(`No slider has a ${kind} card`);
}
