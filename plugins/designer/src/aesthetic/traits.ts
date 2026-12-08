/**
 * What the scorecard shows for each slider at each of its four stops: a summary and a card per
 * kind of trait, each with a title and the "Not" line that says what the design leaves out.
 */
import {
  atStop,
  type AtEachStop,
  type AlsoCard,
  type Position,
} from "./schema.ts";

export type Kind =
  | "corners"
  | "background"
  | "status"
  | "shadows"
  | "accent"
  | "motion"
  | "empty-states"
  | "typeface"
  | "heading-weight"
  | "lines"
  | "layout"
  | "text-size"
  | "buttons"
  | "wording";

/** A card's title and its "Not" line. */
type Words = readonly [title: string, not: string];

export type SliderId =
  | "friendly-authority"
  | "playful-serious"
  | "classic-modern"
  | "everyday-specialist";

type SliderTraits = {
  id: SliderId;
  left: string;
  right: string;
  summaries: AtEachStop<string>;
  /** The cards in the order the section shows them, with their words at each stop. */
  kinds: readonly { kind: Kind; words: AtEachStop<Words> }[];
};

export const SLIDERS: readonly SliderTraits[] = [
  {
    id: "friendly-authority",
    left: "Friendly",
    right: "Authority",
    summaries: [
      "You leaned strongly friendly, so the app should feel soft and warm.",
      "A little friendly: easy to approach, without being cute.",
      "Leaning authority: tidy and sure of itself.",
      "You leaned strongly authority, so the app should feel exact and in control.",
    ],
    kinds: [
      {
        kind: "corners",
        words: [
          ["Very rounded corners", "Not sharp edges"],
          ["Rounded corners", "Not sharp edges"],
          ["Crisp corners", "Not pill shapes"],
          ["Sharp corners", "Not rounded shapes"],
        ],
      },
      {
        kind: "background",
        words: [
          ["Warm tones", "Not cool greys"],
          ["Soft, natural tones", "Not stark white"],
          ["Neutral tones", "Not cream tones"],
          ["Cool tones", "Not warm tints"],
        ],
      },
      {
        kind: "status",
        words: [
          ["Muted status colours", "Not loud alerts"],
          ["Gentle status colours", "Not loud alerts"],
          ["Clear status colours", "Not pastel hints"],
          ["Bold status colours", "Not soft hints"],
        ],
      },
      {
        kind: "shadows",
        words: [
          ["Soft shadows", "Not hard outlines"],
          ["Light shadows", "Not heavy borders"],
          ["Thin borders", "Not floating cards"],
          ["Firm borders", "Not shadows"],
        ],
      },
    ],
  },
  {
    id: "playful-serious",
    left: "Playful",
    right: "Serious",
    summaries: [
      "You leaned strongly playful, so the app can show some personality.",
      "A little playful: moments of delight that never get in the way of the task.",
      "Leaning serious: calm, with few extras.",
      "You leaned strongly serious, so nothing distracts from the work.",
    ],
    kinds: [
      {
        kind: "accent",
        words: [
          ["Accent throughout", "Not an all-grey palette"],
          ["One bright accent", "Not an all-grey palette"],
          ["A hint of accent", "Not colour everywhere"],
          ["Grey surfaces", "Not coloured panels"],
        ],
      },
      {
        kind: "motion",
        words: [
          ["Lively motion", "Not static"],
          ["A little motion", "Not static, not bouncy"],
          ["Quick, quiet motion", "Not bouncy"],
          ["Almost no motion", "Not animated"],
        ],
      },
      {
        kind: "empty-states",
        words: [
          ["Illustration with personality", "Not bare screens"],
          ["Illustration in empty moments", "Not bare screens"],
          ["Plain icons", "Not cartoons"],
          ["Text only", "Not decoration"],
        ],
      },
    ],
  },
  {
    id: "classic-modern",
    left: "Classic",
    right: "Modern",
    summaries: [
      "You leaned strongly classic, so the app should look established and familiar.",
      "Leaning classic: familiar patterns people already know how to use.",
      "Leaning modern: clean and current, nothing showy.",
      "You leaned strongly modern, so the app can look new and bold.",
    ],
    kinds: [
      {
        kind: "typeface",
        words: [
          ["Serif throughout", "Not geometric sans"],
          ["Serif headings", "Not geometric sans"],
          ["Clean sans", "Not serifs"],
          ["Geometric sans", "Not serifs"],
        ],
      },
      {
        kind: "heading-weight",
        words: [
          ["Fine headings", "Not heavy type"],
          ["Steady headings", "Not heavy type"],
          ["Strong headings", "Not thin type"],
          ["Heavy headings", "Not thin type"],
        ],
      },
      {
        kind: "lines",
        words: [
          ["Ruled lines", "Not floating blocks"],
          ["Hairline dividers", "Not heavy rules"],
          ["Space, few lines", "Not ruled tables"],
          ["No lines", "Not ruled tables"],
        ],
      },
      {
        kind: "layout",
        words: [
          ["Traditional layout", "Not asymmetric experiments"],
          ["Even, tidy layout", "Not asymmetric experiments"],
          ["Card grid", "Not long ruled pages"],
          ["Bold, uneven layout", "Not even grids"],
        ],
      },
    ],
  },
  {
    id: "everyday-specialist",
    left: "Everyday",
    right: "Specialist",
    summaries: [
      "You leaned strongly everyday, so the app should be obvious and hard to get wrong.",
      "Mostly everyday use: clear, with little to learn.",
      "Mostly trained users: less explaining, more on screen.",
      "You leaned strongly specialist, so the app can assume people know the job.",
    ],
    kinds: [
      {
        kind: "text-size",
        words: [
          ["Large text", "Not small print"],
          ["Comfortable text", "Not small print"],
          ["Compact text", "Not oversized"],
          ["Small, sharp text", "Not oversized"],
        ],
      },
      {
        kind: "buttons",
        words: [
          ["Big, clear buttons", "Not subtle text links"],
          ["Clear buttons", "Not subtle text links"],
          ["Compact buttons", "Not oversized buttons"],
          ["Small, quiet buttons", "Not oversized buttons"],
        ],
      },
      {
        kind: "wording",
        words: [
          ["Everyday words", "Not jargon"],
          ["Plain language", "Not jargon"],
          ["Trade terms", "Not long explanations"],
          ["Specialist terms", "Not hand-holding"],
        ],
      },
    ],
  },
];

/** Where each slider was left, by its id. */
export type Positions = Readonly<Record<SliderId, Position>>;

/** One trait card, keyed by its slider and kind so a comment on it outlasts a moved slider. */
type TraitCard = {
  key: string;
  kind: Kind;
  position: Position;
  title: string;
  not: string;
};

/** A slider's section: which side leads, how strongly, the summary and the cards. */
type Section = {
  id: SliderId;
  lead: string;
  other: string;
  strongly: boolean;
  position: Position;
  summary: string;
  cards: readonly TraitCard[];
};

const cardKey = (slider: SliderId, kind: Kind) => `${slider}/${kind}`;

export const alsoKey = (card: AlsoCard) => `also/${card.id}`;

/** The scorecard's sections for the sliders where the person left them, in the sliders' order. */
export function scorecard(positions: Positions): Section[] {
  return SLIDERS.map((slider) => {
    const position = positions[slider.id];
    const leftLeads = position <= 2;
    return {
      id: slider.id,
      lead: leftLeads ? slider.left : slider.right,
      other: leftLeads ? slider.right : slider.left,
      strongly: position === 1 || position === 4,
      position,
      summary: atStop(slider.summaries, position),
      cards: slider.kinds.map(({ kind, words }) => {
        const [title, not] = atStop(words, position);
        return { key: cardKey(slider.id, kind), kind, position, title, not };
      }),
    };
  });
}
