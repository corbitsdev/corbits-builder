import { type } from "arktype";
import { defineScreen, type ProjectValues } from "@corbits-builder/plugin";
import {
  fromTokenFile,
  readTokenSet,
  TokenSets,
  type Look,
  type Scheme,
  type ThemeTokenFile,
} from "@corbits-builder/schemas/theme-tokens";
import {
  DesignOverrides,
  DesignSliders,
  type InspirationInputCard,
} from "../aesthetic/schema.ts";
import type { Strength } from "../aesthetic/traits.ts";
import { CUSTOM_SET, pathChange, type Draft } from "./guided.ts";
import {
  composeSet,
  pairingById,
  pairings,
  paletteById,
  palettes,
} from "./palettes-and-pairings.ts";
import { quickDesignById, type QuickDesign } from "./quick-designs.ts";
import { Input, Output, VALUE } from "./schema.ts";

type Answer = typeof Output.infer;

export type Prepared = {
  saved: Draft | null;
  inspiration?: readonly InspirationInputCard[];
};

export const text = {
  title: "Quick designs",
  intro: "Here are some quick designs that could suit your app.",
  addDetails: "Add more details…",
  describe: "Or describe what you have in mind…",
  use: (design: string) => `Use ${design}`,
  guide: "Help me design it",
  custom: (palette: string, pairing: string) =>
    `${palette} colors with ${pairing} fonts`,
  back: "Back",
  steps: {
    sliders: {
      eyebrow: "Let's get started",
      title: "What aesthetic are you going for?",
      intro:
        "Slide each one toward the side that's more like your desired aesthetic. There are no wrong answers, so go with your gut and I'll design around it.",
      feel: "How should it feel?",
      suggestion: "Starting points I suggest for your app",
      question: "Happy with this aesthetic?",
      send: "Continue",
      placeholder: "It's also important to me that…",
    },
    scorecard: {
      question: undefined,
      send: "Looks right",
      placeholder: "Add notes for the designer…",
    },
    color: {
      eyebrow: "Look",
      title: "Pick a color theme",
      intro: "Tap a theme to see it on your app. You can change it later.",
      label: "Colors",
      placeholder: "Add more details…",
    },
    typography: {
      eyebrow: "Look",
      title: "Pick the typography",
      intro:
        "Each one shows a title, a subtitle and a paragraph. Tap one to see it on your app.",
      label: "Fonts",
      placeholder: "Add more details…",
      specimen: {
        title: "Title",
        subtitle: "Subtitle",
        body: "Paragraph text that is easy to read.",
      },
    },
  },
  recommended: "Recommended",
  recommendedBySliders: "Matches your aesthetic sliders.",
  row: { previous: "Show earlier options", next: "Show more options" },
  recommendedFor: {
    palette: (design: string) => `Goes with your fonts in the ${design} look.`,
    pairing: (design: string) => `Goes with your colors in the ${design} look.`,
  },
  sample: {
    title: "Title",
    step: {
      mark: "Look preview",
      links: ["Colors", "Fonts", "Corners"],
      eyebrow: "Preview",
      title: "A taste of this look",
      body: "This preview shows the colors, fonts and corners of this look.",
      primary: "Main button",
      secondary: "Other button",
      link: "A link",
      card: "A card",
      muted: "Quieter text for the details.",
      field: "A text field",
      good: "All good",
      attention: "Needs a look",
      failed: "Failed",
      tiles: ["One", "Two", "Three", "Four"],
    },
  },
  asked: "Which look?",
  added: "You added",
  ask: {
    topic: "Inspiration",
    question: "Do you have any inspiration you would like me to explore?",
    options: {
      quick: {
        label: "Use a quick design",
        description: "Start from one of the designs above.",
        picked: (design: string) => `Start from ${design}.`,
      },
      guided: {
        label: "Help me come up with a design",
        description: "I will guide you through a design discovery process.",
      },
      inspiration: {
        label: "I have some inspiration",
        description:
          "Paste links, drop in screenshots or describe what you like.",
      },
    },
  },
  // The scorecard cards' own words live in sliders.json.
  scorecardTitle: "Review your chosen design aesthetic",
  over: "over",
  strength: {
    strongly: "Strongly",
    somewhat: "Somewhat",
  } satisfies Record<Strength, string>,
  sliders: "Your choices",
  goTo: (side: string) => `Go to ${side}`,
  inspiration: "Also",
  inspirationSummary:
    "Things you showed or told me along the way that I'll hold to.",
  sources: {
    inspiration: "From your inspiration",
    said: "You said",
    objected: "You objected",
  },
  commentOn: (title: string) => `Comment on ${title}`,
  pin: (number: number, title: string) =>
    `Comment ${String(number)} on ${title}`,
  comment: "Comment",
  cancel: "Cancel",
  remove: "Remove",
  pictures: {
    specimen: "Aa",
    body: "Body text",
    figure: "42",
    button: "Pay now",
    quote: (words: string) => `“${words}”`,
  },
};

// The output schema admits only quick design ids, and only on the quick path.
function designOf(output: Answer): QuickDesign {
  if (output.design === undefined)
    throw new Error(`A ${output.path} answer takes no quick design`);
  const design = quickDesignById(output.design);
  if (design === undefined)
    throw new Error(`${output.design} is not a quick design`);
  return design;
}

// The output schema admits only palette and pairing ids.
function partsOf(output: Answer) {
  const { palette, pairing } = output;
  if (palette === undefined || pairing === undefined)
    throw new Error(
      `A ${output.path} answer here takes a palette and a pairing`,
    );
  return { palette: paletteById(palette), pairing: pairingById(pairing) };
}

export function chosenOf(output: Answer): string {
  if (output.path === "quick") return designOf(output).name;
  const { palette, pairing } = partsOf(output);
  return text.custom(palette.name, pairing.name);
}

function themeOf(output: Answer): string {
  if (output.path === "quick") return designOf(output).id;
  return CUSTOM_SET;
}

function tokenFileOf(output: Answer): ThemeTokenFile {
  if (output.path === "quick") return designOf(output).tokens;
  const { palette, pairing } = partsOf(output);
  return composeSet(palette, pairing, output.sliders?.values);
}

function tokenSetsOf(output: Answer) {
  const sets = TokenSets({ [themeOf(output)]: tokenFileOf(output) });
  if (sets instanceof type.errors) throw new Error(sets.summary);
  return sets;
}

function sameScheme(left: Scheme, right: Scheme): boolean {
  const entries = Object.entries(left);
  if (entries.length !== Object.keys(right).length) return false;
  return entries.every(([key, value]) => right[key] === value);
}

function sameLook(left: Look, right: Look): boolean {
  return (
    sameScheme(left.light, right.light) && sameScheme(left.dark, right.dark)
  );
}

// The saved set is the only record of a custom choice. Comparing parsed looks ignores JSONB key
// reordering when matching the pair that composes it again.
function customDraft(project: ProjectValues): Draft {
  const sliders = DesignSliders(project[VALUE.sliders]);
  const overrides = DesignOverrides(project[VALUE.overrides]);
  let draft: Draft = pathChange("inspiration");
  if (!(sliders instanceof type.errors) && !(overrides instanceof type.errors))
    draft = { ...pathChange("guided"), sliders, overrides };
  const saved = readTokenSet({
    sets: project[VALUE.tokens],
    use: CUSTOM_SET,
  });
  if (!("look" in saved)) return draft;
  const values = draft.sliders?.values;
  for (const palette of palettes)
    for (const pairing of pairings)
      if (
        sameLook(
          saved.look,
          fromTokenFile(composeSet(palette, pairing, values)),
        )
      )
        return { ...draft, palette: palette.id, pairing: pairing.id };
  return draft;
}

function savedDraft(project: ProjectValues): Draft | null {
  const theme = project[VALUE.theme];
  if (theme === CUSTOM_SET) return customDraft(project);
  if (typeof theme !== "string" || quickDesignById(theme) === undefined)
    return null;
  return { path: "quick", design: theme };
}

export default defineScreen({
  places: {
    "main-pane": {},
    "prompt-box": {
      size: "sm",
      reply: "Choose a look, or tell me what you would like instead.",
    },
  },
  input: Input,
  output: Output,
  prepare: (input, _data, project): Prepared => {
    const prepared: Prepared = { saved: savedDraft(project) };
    if (input.inspiration !== undefined)
      prepared.inspiration = input.inspiration;
    return prepared;
  },
  describe: {
    says: {
      label: () => "Choose the look",
      chose: chosenOf,
    },
    summary:
      'Shows the person six quick designs over the whole page, each shown as a preview of its look, and asks whether they have inspiration to explore: take one of the quick designs whole, be guided to a look of their own, or describe what they like. The answer takes one of three paths. { path: "quick", design, details }: the person took the quick design whose id is design, and details, when given, is what they added; pass the details on as the mockup\'s lookIdeas. { path: "inspiration", ideas, palette, pairing, details }: the person described or linked the look they like in ideas, then picked a color palette and a type pairing; pass ideas, with details when given, on as the mockup\'s lookIdeas. { path: "guided", sliders, overrides, palette, pairing, details }: the person set four aesthetic sliders, reviewed what they mean and picked a color palette and a type pairing; pass details, when given, on as the mockup\'s lookIdeas.',
    when: "The person is to choose how their app looks before its mockups.",
    unless: "The person already chose a look and has not asked to change it.",
    fields: {
      inspiration: {
        about:
          "Optional list of up to 4 cards for the guided aesthetic scorecard's inspiration row, capturing what the person already shared, said, or objected to in earlier chat. Each card has unique id, title, optional from, and source: 'said' (with quote), 'objected' (with quote), or 'inspiration' (with optional materialNames naming 1 or 2 uploaded image materials, such as ['moodboard.png']). Use from only for extra context such as a filename or earlier step; never repeat 'You said', 'You objected', or 'From your inspiration' because the card badge already shows the source. Omit inspiration when nothing specific came up yet.",
      },
    },
  },
  writes: {
    // Every path ends with a whole set saved, since a mockup starts only from one.
    [VALUE.theme]: themeOf,
    [VALUE.tokens]: tokenSetsOf,
    // A set made on another path clears the sliders and overrides of an earlier guided set.
    [VALUE.sliders]: (output) => {
      if (output.sliders === undefined) return null;
      return output.sliders;
    },
    [VALUE.overrides]: (output) => {
      if (output.overrides === undefined) return null;
      return output.overrides;
    },
  },
});
