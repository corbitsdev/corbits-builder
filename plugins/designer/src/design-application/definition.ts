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
import {
  CARD_PICTURES,
  holdStops,
  SLIDER_CARD_KEYS,
  type Strength,
} from "../aesthetic/traits.ts";
import { fontNames } from "./card-values.ts";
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
  palettes,
} from "./palettes-and-pairings.ts";
import { quickDesignById, type QuickDesign } from "./quick-designs.ts";
import { Input, Output, VALUE, valueFault } from "./schema.ts";
import {
  mismatches,
  scorecardChange,
  scorecardSeen,
} from "./scorecard-seen.ts";

type Answer = typeof Output.infer;

// Every later agent reads the rules, so one that repeats a card would outlast that card's Undo.
const NO_CARD_RULES =
  "The scorecard keeps what a comment changed on a card and hands it to the design, and the person can undo it there. So save no project rule for a comment on a card.";
const DROP_CARD_RULES =
  "These cards are final, and the design gets them as they stand. If a rule saved from a comment on one of them now says the opposite of that card, the person undid that comment: remove that one rule by its id with builder rules remove, and leave its request out of lookIdeas. Keep every other rule, above all one that no card covers or that they stated outside the scorecard.";

const CARD_OVERRIDES = [
  `Changes to single cards, as { title, not, picture?, values?, sample? } by card: ${SLIDER_CARD_KEYS.join(", ")}.`,
  'Give every card you change its title and its not each time. title says what the card now shows; not starts with "Not" and names what that rules out, as in "Slightly rounded corners" with "Not pill shapes".',
  "values sets any of the scorecard's design values by name, written as CSS. The pictures and the finished design both use them, over the sliders, palette and fonts. They replace the values the card had. A color has a light and a dark value; set both, and the pictures show the light one.",
  "The title and the picture have to change together, and a change that would leave the picture as it was is refused. Corners, status, accent, motion, typeface and spacing change by value: radius.md for corners, space.3 for spacing. The decoration card also shows a drop shadow on panels, set with shadow.light.card and shadow.dark.card.",
  "The design has one of each value, so two cards cannot set the same one differently: the accent and the buttons share color.light.primary. When a comment changes a value another changed card set, send that card too, with the new value and a title that is still true.",
  "The tone, empty-states, layout, decoration and buttons cards each have four pictures, which the scorecard lists by number, with what each draws in brackets. No design value changes what those show, so when a comment asks for something another picture shows, such as an even grid, no illustrations or no shaded panels, set picture to its number. Go by what the brackets say it draws: when none draws what the comment asks for, as with a bento or masonry layout, set no picture. The slider stays where it is. On the buttons card a picture changes only filled, outlined or quiet; size.control and radius.control set size and shape.",
  "When neither a value nor a picture shows what a comment asks for, a tone, empty-states, layout or decoration card can still say it: send only a new title and not, and the title stands in place of the picture.",
  NO_CARD_RULES,
  'On any other card, do not change another value to get the card taken: leave that card out, run this again with only step: "scorecard", and tell the person what the scorecard cannot show.',
  'In --input: { "cardOverrides": { "<card>": { "title": "…", "not": "Not …", "picture": 2, "values": { "<value name>": "<CSS>" } } } }, with only the fields it needs.',
  "sample is up to 40 characters of the app's own wording, for a card about words or for the words on the buttons card. On the vocabulary card make it a button's words, two or three of them, since the buttons card shows them too unless it has a sample of its own.",
  "The answer to this call says what changed and what the person sees. Tell them only that. To them the scorecard never closed, so say what changed on it, not that you reopened it.",
].join(" ");

export type Prepared = {
  saved: Draft | null;
  inspiration?: readonly InspirationInputCard[];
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
    scorecard: {
      eyebrow: "Design scorecard",
      title: "What aesthetic are you going for?",
      intro:
        "These are suggested starting points. Move a slider to change the feel of the whole app, or comment on a card to ask for something else.",
      feel: "How should it feel?",
      adjust: "Adjust",
      hide: "Hide sliders",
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
      // In place of the intro once a comment on the scorecard set the fonts, which outrank a pairing.
      fontsSet: (fonts: string) =>
        `Your scorecard sets both fonts to ${fonts}, so these change only sizes and weights. To pick other fonts, go back and undo the font card.`,
      titleSet: (font: string) =>
        `Your scorecard sets the title font to ${font}, so these change the paragraph font and not the title.`,
      bodySet: (font: string) =>
        `Your scorecard sets the paragraph font to ${font}, so these change the title font and not the paragraphs.`,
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
  over: "over",
  strength: {
    strongly: "Strongly",
    somewhat: "Somewhat",
  } satisfies Record<Strength, string>,
  inspiration: "Your design inspiration",
  inspirationSummary: "References and notes you shared so far.",
  sources: {
    inspiration: "From your inspiration",
    said: "You said",
    objected: "You objected",
  },
  customized: "Edited",
  undo: "Undo",
  undoFor: (title: string) => `Undo changes to ${title}`,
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
  const cards = output.overrides?.cardOverrides;
  return text.custom(palette.name, fontNames(pairing.name, cards));
}

function themeOf(output: Answer): string {
  if (output.path === "quick") return designOf(output).id;
  return CUSTOM_SET;
}

function tokenFileOf(output: Answer): ThemeTokenFile {
  if (output.path === "quick") return designOf(output).tokens;
  const { palette, pairing } = partsOf(output);
  return composeSet(
    palette,
    pairing,
    output.sliders?.values,
    output.overrides?.cardOverrides,
  );
}

function tokenSetsOf(output: Answer) {
  const sets = TokenSets({ [themeOf(output)]: tokenFileOf(output) });
  if (sets instanceof type.errors) throw new Error(sets.summary);
  return sets;
}

// A set saved by an earlier Builder can lack a token that sets hold today.
function sameScheme(saved: Scheme, composed: Scheme): boolean {
  return Object.entries(saved).every(([key, value]) => composed[key] === value);
}

function sameLook(saved: Look, composed: Look): boolean {
  return (
    sameScheme(saved.light, composed.light) &&
    sameScheme(saved.dark, composed.dark)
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
  const cards = draft.overrides?.cardOverrides;
  for (const palette of palettes)
    for (const pairing of pairings)
      if (
        sameLook(
          saved.look,
          fromTokenFile(composeSet(palette, pairing, values, cards)),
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

type CardChange = NonNullable<(typeof Input.infer)["cardOverrides"]>[string];

// A new title on its own is for what no picture draws, so it takes the place of the saved one.
const saysOnly = (key: string, change: CardChange, saved?: CardChange) =>
  CARD_PICTURES.has(key) &&
  change.title !== saved?.title &&
  change.picture === undefined &&
  change.values === undefined &&
  change.sample === undefined;

// The scorecard this input opens, over what the project has saved of one.
function draftFor(
  input: Omit<typeof Input.infer, "sliders"> & { sliders?: object | undefined },
  project: ProjectValues,
): Draft | undefined {
  if (!input.step && !input.sliders && !input.cardOverrides) return undefined;
  const saved = DesignOverrides(project[VALUE.overrides]);
  const sliders = DesignSliders(project[VALUE.sliders]);
  const overrides = saved instanceof type.errors ? NO_OVERRIDES : saved;
  const left = slidersOf(sliders instanceof type.errors ? {} : { sliders });
  const next = { ...left, ...input.sliders };
  const cardOverrides = holdStops(left.values, overrides.cardOverrides);
  for (const [key, change] of Object.entries(input.cardOverrides ?? {})) {
    const kept = cardOverrides[key];
    cardOverrides[key] = saysOnly(key, change, kept)
      ? change
      : { ...kept, ...change };
  }
  return {
    ...pathChange("guided"),
    step: "scorecard",
    sliders: next,
    overrides: {
      ...overrides,
      inspiration: input.inspiration ?? overrides.inspiration,
      comments: NO_OVERRIDES.comments,
      cardOverrides: holdStops(next.values, cardOverrides),
    },
  };
}

export default defineSurface({
  slot: "stage",
  reply: "Choose a look, or tell me what you would like instead.",
  input: Input,
  output: Output,
  settles: (output) => output.path !== "guided-feedback",
  validate: (input, project) => {
    const after = draftFor(input, project);
    if (after === undefined || input.cardOverrides === undefined) return [];
    const before = draftFor({ step: "scorecard" }, project) ?? after;
    const fault = valueFault(input.cardOverrides);
    const wrong =
      fault === undefined
        ? mismatches(before, after, input.cardOverrides)
        : [fault];
    if (wrong.length === 0) return [];
    // One problem for all the cards, so the agent reads the instructions once.
    return [
      {
        field: "cardOverrides",
        problem: `${wrong.join("; ")}.`,
        about: CARD_OVERRIDES,
      },
    ];
  },
  prepare: (input, project): Prepared => {
    const scorecard = draftFor(input, project);
    const prepared: Prepared = { saved: scorecard ?? savedDraft(project) };
    const inspiration = scorecard?.overrides?.inspiration ?? input.inspiration;
    if (inspiration !== undefined) prepared.inspiration = inspiration;
    return prepared;
  },
  sees: {
    opened: (input, project) => {
      const after = draftFor(input, project);
      if (after === undefined) return undefined;
      const before = draftFor({ step: "scorecard" }, project) ?? after;
      const asked = Object.keys(input.cardOverrides ?? {});
      return `${scorecardChange(before, after, asked)}\n\n${scorecardSeen(after)}`;
    },
    answered: (output) => {
      if (output.path !== "guided" && output.path !== "guided-feedback")
        return undefined;
      const rules = output.path === "guided" ? DROP_CARD_RULES : NO_CARD_RULES;
      return `${scorecardSeen({ ...output, path: "guided" })}\n${rules}`;
    },
  },
  describe: {
    says: {
      label: () => "Choose the look",
      // An answer with words of the person's own is drawn by the screen's settled view, which
      // shows them; a one-line summary could not.
      chose: (output) => (addsOwn(output) ? undefined : chosenOf(output)),
    },
    summary:
      'Shows the person six quick designs over the whole page, each as a preview, and asks for their inspiration: take a quick design whole, be guided to a look of their own, or describe what they like. Quick, guided, and palette+pairing inspiration answers save the chosen design tokens, which design drafts then start from. The answer by path: { path: "quick", design, details }, the quick design whose id is design; { path: "inspiration", ideas, palette?, pairing?, details? }, the look they described, linked, or attached in ideas, optionally with a color palette and type pairing; { path: "guided", sliders, overrides, palette, pairing, details }, four aesthetic sliders and what they mean, then a palette and a pairing; { path: "guided-feedback", sliders, overrides, details? } chooses no look yet when the person comments on the scorecard. Pass ideas and details, when given, to the design draft as lookIdeas, and pass createTheme: true when inspiration was supplied without a palette and pairing. On guided-feedback, read overrides.comments.comments and details, then run builder execute designer design-application with step: "scorecard" and the cardOverrides that answer them. Change the card the comment is about; move a slider only when a comment is about the whole feel, since it changes its three cards and can change the suggested colors and fonts. The person\'s sliders and earlier card changes are saved, so leave out the sliders and cards that stay as they are.',
    when: "The person is to choose how their app looks before its design drafts: a new look or a redesign.",
    unless:
      "The person already chose a look and has not asked to change it, or asked to see a few ideas or directions, which designer mockup ideas show.",
    fields: {
      inspiration: {
        about:
          "Up to 4 cards for the guided path's inspiration row, holding what the person already shared in chat. Each card has a unique id, a title, an optional from for context the badge does not show (a filename or an earlier step), and a source: 'said' or 'objected' with its quote, or 'inspiration' with optional materialNames naming 1 or 2 uploaded images, such as ['moodboard.png']. Leave it out until something specific has come up.",
      },
      step: { about: "'scorecard' reopens after guided-feedback." },
      sliders: {
        about:
          '{ values: { "friendly-authority", "playful-serious", "young-mature", "mass-elite" }, notes? }. Each of the four values is 1, 2, 3 or 4. Start from the sliders in the guided-feedback answer. A card in cardOverrides keeps its change when its slider moves.',
      },
      cardOverrides: {
        about: CARD_OVERRIDES,
      },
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
    // A set made on another path clears the sliders and overrides of an earlier guided set.
    [VALUE.sliders]: (output) => {
      if (output.sliders === undefined) return null;
      if (output.path === "guided-feedback")
        return { ...output.sliders, unfinished: true };
      return output.sliders;
    },
    [VALUE.overrides]: (output) => {
      if (output.overrides === undefined) return null;
      return output.overrides;
    },
  },
});
