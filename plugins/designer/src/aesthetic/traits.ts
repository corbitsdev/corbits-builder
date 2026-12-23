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
import type { Scheme } from "@corbits-builder/schemas/theme-tokens";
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
    style: "'filled' | 'outlined' | 'quiet'",
  },
  { "+": "reject", kind: "'vocabulary'", sample: Words },
  { "+": "reject", kind: "'spacing'", gap: Px },
);
export type Look = typeof Look.infer;
export type Kind = Look["kind"];

/** The kinds whose words tell the designer what no design token holds. */
export const PROSE_KINDS: ReadonlySet<Kind> = new Set<Kind>([
  "buttons",
  "decoration",
  "empty-states",
  "layout",
  "tone",
  "vocabulary",
]);

// No design value draws these, so a comment picks from the pictures the card's stops have. The
// vocabulary card's picture is its words, which a sample sets.
const hasPictures = (kind: Kind) =>
  PROSE_KINDS.has(kind) && kind !== "vocabulary";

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

// A card draws one kind of look at every stop, so its key never changes and a comment on it
// outlasts a moved slider.
export const SLIDER_CARD_KEYS = SLIDERS.flatMap((slider) =>
  slider.cards.map(({ stops }) => cardKey(slider.id, stops[0].look.kind)),
);

// Named closely enough that a bento or masonry layout is not taken for one of them.
const LAYOUT_DRAWINGS = {
  uneven: "one big number beside text",
  grid: "even grid of equal cells",
  columns: "three equal columns",
  column: "single column",
};

// What a picture draws, which its title does not always say.
function drawingOf(look: Look) {
  if (look.kind === "tone") return look.voice;
  if (look.kind === "empty-states") return look.scene;
  if (look.kind === "layout") return LAYOUT_DRAWINGS[look.layout];
  if (look.kind === "decoration") return look.decoration;
  if (look.kind === "buttons") return look.style;
  return look.kind;
}

/** The pictures a card can be switched to, in its stops' order, by card. */
export const CARD_PICTURES: ReadonlyMap<string, readonly string[]> = new Map(
  SLIDERS.flatMap(({ id, cards }) =>
    cards
      .filter(({ stops }) => hasPictures(stops[0].look.kind))
      .map(({ stops }) => [
        cardKey(id, stops[0].look.kind),
        stops.map(({ title, look }) => `${title} (${drawingOf(look)})`),
      ]),
  ),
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

// Whether the accent card leaves the app's surfaces gray, with no change of its own.
function hasGraySurfaces(values: SliderValues, overrides: CardOverrides) {
  return SLIDERS.some(({ id, cards }) =>
    cards.some(({ stops }) => {
      const { look } = atStop(stops, values[id]);
      if (look.kind !== "accent" || look.tint > 0) return false;
      return overrides[cardKey(id, look.kind)] === undefined;
    }),
  );
}

const setsColor = (values: Readonly<Record<string, string>> = {}) =>
  Object.keys(values).some((name) => name.startsWith("color."));

/**
 * The scorecard's sections for the sliders where the person left them, in the sliders' order. What
 * Builder changed on a card outlasts a moved slider.
 */
export function scorecard(values: SliderValues, overrides: CardOverrides = {}) {
  const graySurfaces = hasGraySurfaces(values, overrides);
  return SLIDERS.map((slider) => {
    const position = values[slider.id];
    const lead = atStop(LEADS, position);
    return {
      id: slider.id,
      slider,
      lead: slider[lead],
      other: slider[OTHER[lead]],
      strength: atStop(STRENGTHS, position),
      position,
      summary: atStop(slider.summaries, position),
      cards: slider.cards.map(({ stops }) => {
        const key = cardKey(slider.id, stops[0].look.kind);
        const own = overrides[key];
        const customized = own !== undefined;
        // Panels follow the surfaces, unless a comment colored the panels themselves.
        const gray = graySurfaces && !setsColor(own?.values);
        // An outline is neutral until a comment colors the buttons themselves.
        const inked = own?.values?.["color.light.primary"] !== undefined;
        // A panel is flat until a comment gives the panels themselves a shadow.
        const raised = own?.values?.["shadow.light.card"] !== undefined;
        const stop = atStop(stops, own?.picture ?? own?.stop ?? position);
        return { key, customized, gray, inked, raised, ...stop, ...own };
      }),
    };
  });
}

/**
 * Changed cards with the stop each changed on. A card's new title describes the picture it had
 * there, so a slider moved later must not redraw or resize it. Words alone in a picture's place have
 * none to hold.
 */
export function holdStops(
  values: SliderValues,
  overrides: CardOverrides = {},
): CardOverrides {
  const held = { ...overrides };
  for (const { position, cards } of scorecard(values, overrides))
    for (const { key } of cards) {
      const own = overrides[key];
      if (own === undefined || own.stop !== undefined) continue;
      if (own.values !== undefined || own.picture !== undefined)
        held[key] = { ...own, stop: position };
    }
  return held;
}

/**
 * What Builder changed, without what the person takes back: a card, all of a slider's cards, or a
 * group of design values. `over` starts the name of each. A card that loses a value loses its title
 * too, which named it, and keeps the rest.
 */
export function takeBack(
  overrides: DesignOverrides,
  over: string,
): DesignOverrides {
  const cardOverrides: CardOverrides = {};
  for (const [card, own] of Object.entries(overrides.cardOverrides ?? {})) {
    const names = Object.keys(own.values ?? {});
    const whole = card.startsWith(over);
    if (!whole && !names.some((name) => name.startsWith(over))) {
      cardOverrides[card] = own;
      continue;
    }
    const { title: _title, not: _not, values = {}, ...kept } = own;
    const left = Object.entries(values).filter(
      ([name]) => !name.startsWith(over),
    );
    if (whole || (left.length === 0 && kept.picture === undefined)) continue;
    cardOverrides[card] = kept;
    if (left.length > 0)
      cardOverrides[card] = { ...kept, values: Object.fromEntries(left) };
  }
  return { ...overrides, cardOverrides };
}

type Section = ReturnType<typeof scorecard>[number];
export type ScorecardCard = Section["cards"][number];

/** The words on the example button: its own, or else those the vocabulary card shows. */
export function buttonLabel(sections: readonly Section[]): string {
  const cards = sections.flatMap((section) => section.cards);
  const own = cards.find(({ look }) => look.kind === "buttons")?.sample;
  if (own !== undefined) return own;
  for (const { look, sample } of cards)
    if (look.kind === "vocabulary") return sample ?? look.sample;
  throw new Error("No slider has a vocabulary card");
}

/**
 * The words a changed card shows in place of its picture. No design value draws a prose card, so a
 * preset picture would contradict what Builder changed on it.
 */
export function wordsOn({
  customized,
  look,
  picture,
  sample,
  title,
  values,
}: ScorecardCard) {
  if (!customized) return undefined;
  // Its picture is words, so the app's own always stand there.
  if (look.kind === "vocabulary" && sample !== undefined) return sample;
  if (values !== undefined || picture !== undefined) return undefined;
  if (PROSE_KINDS.has(look.kind)) return sample ?? title;
  return sample;
}

/** Whether a comment put the layout card on its even grid. */
export function asksForGrid(sections: readonly Section[]): boolean {
  return sections.some(({ cards }) =>
    cards.some(
      (card) =>
        card.customized &&
        card.look.kind === "layout" &&
        card.look.layout === "grid" &&
        wordsOn(card) === undefined,
    ),
  );
}

// The design's CSS properties each picture in graphic.module.css draws from.
const DRAWN: Readonly<Record<string, readonly string[]>> = {
  corners: ["radius"],
  tone: ["radius", "border", "shadow-card", "space-2", "space-3"],
  status: [
    "success",
    "success-foreground",
    "warning",
    "warning-foreground",
    "radius-sm",
    "space-2",
  ],
  accent: ["accent", "primary", "radius", "space-2"],
  "accent/none": ["accent", "radius", "space-2"],
  "empty-states/lively-shapes": [
    "primary",
    "warning-foreground",
    "radius-sm",
    "space-3",
  ],
  "empty-states/shapes": [
    "primary",
    "warning-foreground",
    "radius-sm",
    "space-3",
  ],
  "empty-states/icon": ["muted-foreground"],
  "empty-states/text": ["primary", "radius-control", "space-2"],
  motion: ["primary", "duration-large", "ease-out", "space-2"],
  typeface: [
    "font-display",
    "font-weight-heading",
    "font-size-display",
    "font-sans",
    "font-size-body",
    "line-height-body",
    "muted-foreground",
    "space-1",
  ],
  layout: ["radius-sm", "space-2"],
  "decoration/glow": ["primary", "warning-foreground", "radius-lg", "space-2"],
  "decoration/gradient": ["primary", "border", "radius-lg", "space-2"],
  "decoration/glow/gray": [
    "foreground",
    "muted-foreground",
    "radius-lg",
    "space-2",
  ],
  "decoration/gradient/gray": ["foreground", "border", "radius-lg", "space-2"],
  "decoration/rule": ["space-2"],
  "decoration/none": ["space-2"],
  "buttons/filled": [
    "primary",
    "primary-foreground",
    "radius-control",
    "control-height",
    "font-size-body",
    "font-sans",
  ],
  "buttons/outlined": [
    "border",
    "radius-control",
    "control-height",
    "font-size-body",
    "font-sans",
  ],
  "buttons/outlined/inked": [
    "primary",
    "radius-control",
    "control-height",
    "font-size-body",
    "font-sans",
  ],
  "buttons/quiet": [
    "muted-foreground",
    "radius-control",
    "control-height",
    "font-size-body",
    "font-sans",
  ],
  vocabulary: ["border", "radius", "font-sans"],
  spacing: ["space-3"],
};
// The panel behind every picture is mixed from these.
const ON_EVERY_CARD = ["foreground", "card"];

function variantOf({
  look,
  gray,
  inked,
}: Pick<ScorecardCard, "look" | "gray" | "inked">) {
  if (look.kind === "accent" && look.bar === 0) return `${look.kind}/none`;
  if (look.kind === "empty-states") return `${look.kind}/${look.scene}`;
  if (look.kind === "decoration") {
    const shaded = look.decoration === "glow" || look.decoration === "gradient";
    return `${look.kind}/${look.decoration}${gray && shaded ? "/gray" : ""}`;
  }
  if (look.kind === "buttons") {
    const outline = look.style === "outlined" && inked ? "/inked" : "";
    return `${look.kind}/${look.style}${outline}`;
  }
  return look.kind;
}

function drawnBy(card: ScorecardCard): readonly string[] {
  const drawn = [...ON_EVERY_CARD, ...(DRAWN[variantOf(card)] ?? [])];
  if (card.look.kind === "decoration" && card.raised) drawn.push("shadow-card");
  return drawn;
}

/** Whether a card's picture, rather than words in its place, draws from a CSS property. */
export function draws(card: ScorecardCard, property: string): boolean {
  return wordsOn(card) === undefined && drawnBy(card).includes(property);
}

// What graphic.tsx takes from the stop itself. The rest of a look is in the design's values.
function sceneOf(card: ScorecardCard, label: string) {
  const { look } = card;
  if (look.kind === "tone") return [look.voice, look.heading];
  if (look.kind === "accent") return [look.bar];
  if (look.kind === "layout") return [look.layout, look.blocks];
  if (look.kind === "vocabulary") return [look.sample];
  if (look.kind === "buttons") return [variantOf(card), label];
  return [variantOf(card)];
}

/** Whether two states of a card show the same picture, whatever colors and sizes it is drawn in. */
export function samePicture(one: ScorecardCard, other: ScorecardCard) {
  const [a, b] = [one, other].map((card) =>
    JSON.stringify(wordsOn(card) ?? sceneOf(card, "")),
  );
  return a === b;
}

/** What each card's picture shows, by card, to tell which pictures a change redraws. */
export function pictures(
  sections: readonly Section[],
  tokens: Scheme,
): Map<string, string> {
  const label = buttonLabel(sections);
  return new Map(
    sections
      .flatMap(({ cards }) => cards)
      .map((card) => {
        const words = wordsOn(card);
        if (words !== undefined) return [card.key, JSON.stringify([words])];
        const drawn = drawnBy(card).map((property) => tokens[property]);
        return [card.key, JSON.stringify([sceneOf(card, label), ...drawn])];
      }),
  );
}
