import { type } from "arktype";
import {
  atStop,
  Position,
  SLIDER_IDS,
  type InspirationCard,
  type AtEachStop,
  type CardOverrides,
  type DesignOverrides,
  type SliderId,
  type SliderValues,
} from "./schema.ts";
import sliders from "./sliders.json";

const Words = type("0 < string <= 120");
const Px = type("0 <= number <= 200");
const Percent = type("0 <= number <= 100");
const Family = type("'geometric' | 'sans' | 'serif'");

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
export type LookOf<K extends Kind> = Extract<Look, { kind: K }>;

// Words that take over while the accent card is at one of these stops, because the stop's own words
// would contradict it.
const OnAccent = type({
  "+": "reject",
  stops: Position.array().atLeastLength(1),
  title: Words,
  not: Words,
});

const Stop = type({
  "+": "reject",
  title: Words,
  not: Words,
  look: Look,
  "onAccent?": OnAccent,
});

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

function cardOf(kind: Kind) {
  for (const slider of SLIDERS) {
    const card = slider.cards.find(({ stops }) => stops[0].look.kind === kind);
    if (card !== undefined) return { slider: slider.id, stops: card.stops };
  }
  throw new Error(`No slider has a ${kind} card`);
}

function isKind<K extends Kind>(look: Look, kind: K): look is LookOf<K> {
  return look.kind === kind;
}

export function lookAt<K extends Kind>(kind: K, position: Position): LookOf<K> {
  const { slider, stops } = cardOf(kind);
  const { look } = atStop(stops, position);
  if (!isKind(look, kind))
    throw new Error(`The ${slider} ${kind} card draws ${look.kind}`);
  return look;
}

export function stopOf(values: SliderValues, kind: Kind): Position {
  return values[cardOf(kind).slider];
}

/** What the other sliders decide about a picture, so it contradicts none of their cards. */
export type SharedLook = {
  /** The corner in px, once the person leans away from rounded shapes. */
  corner: number | undefined;
  /** Whether surfaces hold no accent color. */
  gray: boolean;
  /** The words on a button, as the wording card says them. */
  sample: string;
};

export function sharedLook(values: SliderValues): SharedLook {
  const corners = stopOf(values, "corners");
  let corner: number | undefined;
  if (atStop(LEADS, corners) === "right")
    corner = lookAt("corners", corners).radius;
  return {
    corner,
    gray: lookAt("accent", stopOf(values, "accent")).tint === 0,
    sample: lookAt("vocabulary", stopOf(values, "vocabulary")).sample,
  };
}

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

const cardKey = (slider: SliderId, kind: Kind) => `${slider}/${kind}`;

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
  const accent = stopOf(values, "accent");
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
        const { onAccent, ...stop } = atStop(stops, position);
        if (onAccent?.stops.includes(accent) === true) {
          stop.title = onAccent.title;
          stop.not = onAccent.not;
        }
        return { key, ...stop, ...overrides[key] };
      }),
    };
  });
}
