import { type } from "arktype";
import { defineSurface, type ProjectValues } from "@corbits-builder/plugin";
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
import {
  CUSTOM_SET,
  NO_OVERRIDES,
  pathChange,
  slidersOf,
  type Draft,
} from "./guided.ts";
import {
  composeSet,
  pairingById,
  pairings,
  paletteById,
  palettesWith,
} from "./palettes-and-pairings.ts";
import { designById, MadePalettes } from "./made-palettes.ts";
import type { QuickDesign } from "./quick-designs.ts";
import { Input, Output, VALUE } from "./schema.ts";

type Answer = typeof Output.infer;

export type Prepared = {
  saved: Draft | null;
  inspiration?: readonly InspirationInputCard[];
  palettes?: MadePalettes | undefined;
};

export const text = {
  eyebrow: "Look",
  title: "Quick designs",
  intro: "Here are some quick designs that could suit your app.",
  scheme: { label: "Preview color mode", light: "Light", dark: "Dark" },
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
        "Move each slider toward the feel you want. There are no wrong answers—I will design around your choices.",
      feel: "How should it feel?",
      suggestion: "Suggested starting points for your app",
      question: "Do these settings feel right?",
      forward: "Continue",
      placeholder: "Ask a question…",
    },
    scorecard: {
      eyebrow: "Design scorecard",
      forward: "Looks right",
      send: "Send comments",
      sent: "Sent scorecard comments",
      placeholder: "Add more details…",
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
  recommendedForApp: "Made for your app.",
  recommendedBySliders: "Matches your aesthetic sliders.",
  row: { previous: "Show earlier options", next: "Show more options" },
  recommendedFor: {
    palette: (design: string) => `Goes with your fonts in the ${design} look.`,
    pairing: (design: string) => `Goes with your colors in the ${design} look.`,
  },
  sample: {
    title: "Title",
    step: {
      frame: "Look preview",
      app: "Your app",
      nav: ["Home", "Activity", "People", "Files", "Settings"],
      eyebrow: "This week",
      title: "Good morning",
      share: "Share",
      add: "New",
      stats: [
        { value: "24", label: "Active" },
        { value: "18", label: "In review" },
        { value: "42", label: "Done" },
      ],
      status: { done: "Done", review: "In review", blocked: "Blocked" },
      rows: [
        {
          initials: "AO",
          name: "Ada Okafor",
          note: "Updated the plan",
          when: "2 min ago",
          status: "done" as const,
        },
        {
          initials: "LM",
          name: "Luis Moreno",
          note: "Asked for a review",
          when: "1 hr ago",
          status: "review" as const,
        },
        {
          initials: "MT",
          name: "Mei Tanaka",
          note: "Flagged a problem",
          when: "3 hr ago",
          status: "blocked" as const,
        },
        {
          initials: "JP",
          name: "Jo Park",
          note: "Added two files",
          when: "Yesterday",
          status: "done" as const,
        },
      ],
      phone: {
        day: "Thursday",
        title: "Today",
        chart: "This week",
        total: "128",
        done: "Review notes",
        tasks: ["Reply to Luis", "Plan next week"],
      },
    },
  },
  asked: "Visual theme",
  added: "You added",
  // The ideas of an answer that is files alone.
  sharedFiles: "Shared inspiration files.",
  ask: {
    topic: "",
    question: "How would you like to choose the look?",
    options: {
      quick: {
        label: "Use a quick design",
        description: "Start from one of the designs above.",
        picked: (design: string) => `Start from ${design}.`,
      },
      guided: {
        label: "Help me come up with a design",
        description: "Answer a few quick questions to shape your look.",
        chip: "Help me design",
      },
      inspiration: {
        label: "I have some inspiration",
        description:
          "Paste links, drop in screenshots or describe what you like.",
        chip: "Use my inspiration",
        placeholder: "Add more details about your inspiration…",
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
  inspiration: "Your design inspiration",
  inspirationSummary: "References and notes you shared so far.",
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
  const design = designById(output.design, output.palettes);
  if (design === undefined)
    throw new Error(`${output.design} is not a quick design`);
  return design;
}

// The output schema admits only palette and pairing ids.
function partsOf(output: Answer) {
  const { palette, palettes, pairing } = output;
  if (palette === undefined || pairing === undefined)
    throw new Error(
      `A ${output.path} answer here takes a palette and a pairing`,
    );
  return {
    palette: paletteById(palette, palettes),
    pairing: pairingById(pairing),
  };
}

/** Whether an answer carries words of the person's own beside the look it names. */
function addsOwn(output: Answer): boolean {
  return [
    output.ideas,
    output.details,
    output.sliders?.notes,
    output.overrides?.notes,
  ].some((part) => part !== undefined && part.length > 0);
}

export function chosenOf(output: Answer): string {
  if (output.path === "quick") return designOf(output).name;
  if (output.path === "guided-feedback") return text.steps.scorecard.sent;
  if (
    output.path === "inspiration" &&
    (output.palette === undefined || output.pairing === undefined)
  )
    return "Your inspiration";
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

function palettesIn(project: ProjectValues): MadePalettes | undefined {
  const palettes = MadePalettes(project[VALUE.palettes]);
  return palettes instanceof type.errors ? undefined : palettes;
}

// The saved set is the only record of a custom choice. Comparing parsed looks ignores JSONB key
// reordering when matching the pair that composes it again.
function customDraft(project: ProjectValues, offered?: MadePalettes): Draft {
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
  for (const palette of palettesWith(offered))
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

function savedDraft(
  project: ProjectValues,
  offered?: MadePalettes,
): Draft | null {
  const theme = project[VALUE.theme];
  if (theme === CUSTOM_SET) return customDraft(project, offered);
  if (typeof theme !== "string" || designById(theme, offered) === undefined)
    return null;
  return { path: "quick", design: theme };
}

export default defineSurface({
  slot: "stage",
  reply: "Choose a look, or tell me what you would like instead.",
  input: Input,
  output: Output,
  settles: (output) => output.path !== "guided-feedback",
  prepare: (input, project): Prepared => {
    const palettes = input.palettes ?? palettesIn(project);
    if (input.step || input.sliders || input.cardOverrides) {
      const rawO = DesignOverrides(project[VALUE.overrides]);
      const rawS = DesignSliders(project[VALUE.sliders]);
      const overrides = rawO instanceof type.errors ? NO_OVERRIDES : rawO;
      const inspiration = input.inspiration ?? overrides.inspiration;
      const cards = { ...overrides.cardOverrides };
      for (const [key, value] of Object.entries(input.cardOverrides ?? {}))
        cards[key] = { ...cards[key], ...value };
      const { comments } = NO_OVERRIDES;
      const next = { ...overrides, inspiration, comments };
      if (Object.keys(cards).length > 0) next.cardOverrides = cards;
      else delete next.cardOverrides;
      const s = rawS instanceof type.errors ? {} : { sliders: rawS };
      const sliders = slidersOf(s);
      return {
        saved: {
          ...pathChange("guided"),
          step: "scorecard",
          sliders: { ...sliders, ...input.sliders },
          overrides: next,
        },
        inspiration,
        palettes,
      };
    }
    const prepared: Prepared = {
      saved: savedDraft(project, palettes),
      palettes,
    };
    if (input.inspiration !== undefined)
      prepared.inspiration = input.inspiration;
    return prepared;
  },
  describe: {
    says: {
      label: () => "Choose the look",
      // An answer with words of the person's own is drawn by the screen's settled view, which
      // shows them; a one-line summary could not.
      chose: (output) => (addsOwn(output) ? undefined : chosenOf(output)),
    },
    summary:
      'Shows the person the palettes and six quick designs over the whole page, each as a preview, and asks for their inspiration: take a quick design whole, be guided to a look of their own, or describe what they like. Quick, guided, and palette+pairing inspiration answers save the chosen design tokens, which design drafts then start from. The answer by path: { path: "quick", design, details }, the quick design whose id is design; { path: "inspiration", ideas, palette?, pairing?, details? }, the look they described, linked, or attached in ideas, optionally with a color palette and type pairing; { path: "guided", sliders, overrides, palette, pairing, details }, four aesthetic sliders and what they mean, then a palette and a pairing; { path: "guided-feedback", sliders, overrides, details? } chooses no look yet when the person comments on the scorecard. Pass ideas and details, when given, to the design draft as lookIdeas, and pass createTheme: true when inspiration was supplied without a palette and pairing. On guided-feedback, read overrides.comments.comments and details, adjust sliders (passing the person\'s values so unsaved moves stay) and/or cardOverrides ({ title?, not? } keyed by card target like "friendly-authority/corners"; prior overrides stay), and run builder execute designer design-application with step: "scorecard".',
    when: "The person is to choose how their app looks before its design drafts: a new look or a redesign.",
    unless:
      "The person already chose a look and has not asked to change it, or asked to see a few ideas or directions, which designer mockup ideas show.",
    fields: {
      palettes: {
        about:
          'Two color palettes made for this app, whenever the person is to choose a look: [{ name: "Low Water", why: "The grey green of the mud flats at low tide.", page: "#f6f4ee", card: "#ffffff", text: "#1c2723", main: "#4a6b5d", highlight: "#d9b36c" }]. What the person named comes first. main is for buttons, highlight is the second color. A dark app has a dark page, a dark card and light text.',
      },
      inspiration: {
        about:
          "Up to 4 cards for the guided path's inspiration row, holding what the person already shared in chat. Each card has a unique id, a title, an optional from for context the badge does not show (a filename or an earlier step), and a source: 'said' or 'objected' with its quote, or 'inspiration' with optional materialNames naming 1 or 2 uploaded images, such as ['moodboard.png']. Leave it out until something specific has come up.",
      },
      step: { about: "'scorecard' reopens after guided-feedback." },
      sliders: {
        about:
          '{ values: { "friendly-authority", "playful-serious", "young-mature", "mass-elite" }, notes? }. Each of the four values is 1, 2, 3 or 4. Start from the sliders in the guided-feedback answer.',
      },
      cardOverrides: { about: "Word overrides ({ title?, not? }) by key." },
    },
  },
  writes: {
    // Save tokens when a complete palette+pairing or quick design was chosen; inspiration-only answers
    // clear prior theme and tokens (null) so redesign creates a custom theme from lookIdeas with createTheme: true.
    [VALUE.theme]: (output) => {
      if (output.path === "guided-feedback") return undefined;
      if (
        output.path === "inspiration" &&
        (output.palette === undefined || output.pairing === undefined)
      )
        return null;
      return themeOf(output);
    },
    [VALUE.tokens]: (output) => {
      if (output.path === "guided-feedback") return undefined;
      if (
        output.path === "inspiration" &&
        (output.palette === undefined || output.pairing === undefined)
      )
        return null;
      return tokenSetsOf(output);
    },
    // Also after comments on the scorecard, which open the screen again.
    [VALUE.palettes]: (output) => output.palettes ?? null,
    // A set made on another path clears the sliders and overrides of an earlier guided set.
    [VALUE.sliders]: (output) => {
      if (output.path === "guided-feedback") return undefined;
      if (output.sliders === undefined) return null;
      return output.sliders;
    },
    [VALUE.overrides]: (output) => {
      if (output.overrides === undefined) return null;
      return output.overrides;
    },
  },
});
