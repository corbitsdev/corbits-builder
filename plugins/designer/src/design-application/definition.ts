import { type } from "arktype";
import { defineScreen, type ProjectValues } from "@corbits-builder/plugin";
import { TokenSets } from "@corbits-builder/schemas/theme-tokens";
import { DesignOverrides, DesignSliders } from "../aesthetic/schema.ts";
import { cornerStop, CUSTOM_SET, pathChange, type Draft } from "./guided.ts";
import {
  composeSet,
  cornersAt,
  pairingById,
  pairings,
  paletteById,
  palettes,
} from "./palettes-and-pairings.ts";
import { quickDesignById, type QuickDesign } from "./quick-designs.ts";
import { Input, Output, VALUE } from "./schema.ts";

type Answer = typeof Output.infer;

/**
 * The saved sample page the designs are drawn on, and the choice the saved design was made of;
 * each null where the project's values are not read or hold none.
 */
export type Prepared = { sample: string | null; saved: Draft | null };

export const text = {
  title: "Quick designs",
  intro:
    "Here are some quick designs, each shown on the same sample page. Your own screens come later.",
  /** The prompt box's placeholder with a design picked, then with none. */
  addDetails: "Add more details...",
  describe: "Or describe what you have in mind...",
  /** The chip in the prompt box once a design is picked. */
  use: (design: string) => `Use ${design}`,
  /** Send's label once the person asks to be guided. */
  guide: "Help me design it",
  /** A design of the person's own, by the palette and pairing it is made of. */
  custom: (palette: string, pairing: string) =>
    `${palette} colors with ${pairing} fonts`,
  /** Goes back a step, or from the first back to the designs. */
  back: "Back",
  /** Each step's words: over the page, then in the prompt box (a question, Send's label, the placeholder). */
  steps: {
    sliders: {
      eyebrow: "Let's get started",
      title: "What look are you going for?",
      intro:
        "Slide each one toward the side that feels more like your app. There are no wrong answers. Go with your gut and I'll design around it.",
      feel: "How should it feel?",
      suggestion: "Starting points I suggest for your app",
      question: "Happy with this look?",
      send: "Continue",
      placeholder: "It's also important to me that...",
    },
    scorecard: {
      question: "Does this look right?",
      send: "Looks right",
      placeholder: "Tell me what to change...",
    },
    color: {
      eyebrow: "Colors",
      title: "Choose your colors",
      intro:
        "Click a set of colors to see it on a sample page. You can change it later.",
      label: "Colors",
      placeholder: "Add more details...",
    },
    typography: {
      eyebrow: "Fonts",
      title: "Choose your fonts",
      intro:
        "Click a font style to see it on a sample page. You can change it later.",
      label: "Fonts",
      placeholder: "Add more details...",
      specimen: {
        title: "Title",
        subtitle: "Subtitle",
        body: "Paragraph text that is easy to read.",
      },
    },
  },
  recommended: "Recommended",
  /** Each palette's line under its name. */
  palettes: {
    linen: "Warm beige and clay red",
    harbour: "Cool grays, deep blue",
    sage: "Soft greens, natural",
    plum: "Light lilac, rich purple",
    night: "Dark, low glare",
  },
  noSample:
    "I need a first draft of your app's main screen before I can show designs.",
  /** The words on the one sample every look is drawn on: about the style, never about an app. */
  sample: {
    mark: "Style sample",
    links: ["Colors", "Fonts", "Corners"],
    eyebrow: "Sample",
    title: "A taste of this look",
    body: "This sample shows the colors, fonts and corners of one style. Your own screens come later, when your design is crafted.",
    primary: "Main button",
    secondary: "Other button",
    link: "A link",
    card: "A card",
    muted: "Quieter text for the details.",
    field: "A text field",
    good: "All good",
    attention: "Needs a look",
  },
  asked: "Which design?",
  ask: {
    topic: "Inspiration",
    question: "Do you have any inspiration you would like me to explore?",
    options: {
      quick: {
        label: "Choose a quick design",
        description: "Start from one of the designs above.",
        picked: (design: string) => `Start from ${design}.`,
      },
      guided: {
        label: "Help me come up with a design",
        description: "I will ask a few questions about the feel you want.",
      },
      inspiration: {
        label: "I have some inspiration",
        description: "Paste links or describe what you like.",
      },
    },
  },
  refused: {
    noSample: {
      problem:
        "The project has no sample page of the person's app to show the designs on.",
      otherwise:
        "Run designer draft-sample first, then open design-application once the sample page is saved.",
    },
  },
};

/** The quick design a quick answer took; the output schema admits only their ids, on that path. */
export function designOf(output: Answer): QuickDesign {
  if (output.design === undefined)
    throw new Error(`A ${output.path} answer takes no quick design`);
  const design = quickDesignById(output.design);
  if (design === undefined)
    throw new Error(`${output.design} is not a quick design`);
  return design;
}

/** The palette and pairing a custom set is composed of; the output schema admits only their ids. */
function partsOf(output: Answer) {
  const { palette, pairing } = output;
  if (palette === undefined || pairing === undefined)
    throw new Error(
      `A ${output.path} answer here takes a palette and a pairing`,
    );
  return { palette: paletteById(palette), pairing: pairingById(pairing) };
}

/** What the person chose, as the conversation tells it once the screen is answered. */
export function chosenOf(output: Answer): string {
  if (output.path === "quick") return designOf(output).name;
  const { palette, pairing } = partsOf(output);
  return text.custom(palette.name, pairing.name);
}

function themeOf(output: Answer): string {
  if (output.path === "quick") return designOf(output).id;
  return CUSTOM_SET;
}

function tokenFileOf(output: Answer): unknown {
  if (output.path === "quick") return designOf(output).tokens;
  const { palette, pairing } = partsOf(output);
  return composeSet(palette, pairing, cornersAt(cornerStop(output)));
}

function tokenSetsOf(output: Answer) {
  const sets = TokenSets({ [themeOf(output)]: tokenFileOf(output) });
  if (sets instanceof type.errors) throw new Error(sets.summary);
  return sets;
}

// The saved set is the one record of a custom choice, so its palette and pairing are the pair
// that composes it again.
function customDraft(project: ProjectValues): Draft {
  const sliders = DesignSliders(project[VALUE.sliders]);
  const overrides = DesignOverrides(project[VALUE.overrides]);
  let draft: Draft = pathChange("inspiration");
  if (!(sliders instanceof type.errors) && !(overrides instanceof type.errors))
    draft = { ...pathChange("guided"), sliders, overrides };
  const saved = JSON.stringify(project[VALUE.tokens]);
  const corners = cornersAt(cornerStop(draft));
  for (const palette of palettes)
    for (const pairing of pairings) {
      const sets = { [CUSTOM_SET]: composeSet(palette, pairing, corners) };
      if (JSON.stringify(sets) === saved)
        return { ...draft, palette: palette.id, pairing: pairing.id };
    }
  return draft;
}

/** The choice the saved design was made of, so a reopened screen starts on it. */
function savedDraft(project: ProjectValues): Draft | null {
  const theme = project[VALUE.theme];
  if (theme === CUSTOM_SET) return customDraft(project);
  if (typeof theme !== "string" || quickDesignById(theme) === undefined)
    return null;
  return { path: "quick", design: theme };
}

function heldOnPlan(project: ProjectValues) {
  // planStepRefusal in packages/plugin-host/src/coordinator.ts checks a plan's screen step with no
  // project values at all, while screenRefusal there passes every declared read, saved or not, so
  // only a plan holding the step leaves the sample page out.
  return !Object.hasOwn(project, VALUE.sample);
}

function sampleOf(project: ProjectValues): string | null {
  const saved = project[VALUE.sample];
  if (typeof saved !== "string") return null;
  return saved;
}

export default defineScreen({
  places: {
    "main-pane": {},
    "prompt-box": {
      size: "sm",
      reply: "Choose a design, or tell me what you would like instead.",
    },
  },
  input: Input,
  output: Output,
  validate: (_input, _data, project) => {
    if (heldOnPlan(project) || sampleOf(project) !== null) return [];
    return [{ field: VALUE.sample, ...text.refused.noSample }];
  },
  // An answered screen is drawn with no project values, so it prepares without the sample too.
  prepare: (_input, _data, project): Prepared => ({
    sample: sampleOf(project),
    saved: savedDraft(project),
  }),
  describe: {
    says: {
      label: () => "Choose a quick design",
      chose: chosenOf,
    },
    summary:
      'Shows the person six quick designs over the whole page, each drawn on the project\'s own sample page, and asks whether they have inspiration to explore: take one of the designs whole, be guided to a design of their own, or describe what they like. Builder reads the sample page itself; pass nothing. The answer takes one of three paths. { path: "quick", design, details }: the person took the quick design whose id is design, and details, when given, is what they added; Builder has saved the design\'s id as design.theme and its tokens as design.tokens, so pass the details on as the mockup\'s lookIdeas. { path: "inspiration", ideas, palette, pairing, details }: the person described or linked the look they like in ideas, then picked a color palette and a type pairing; Builder has saved their own set of tokens as design.theme custom in design.tokens, so pass ideas, with details when given, on as the mockup\'s lookIdeas. { path: "guided", sliders, overrides, palette, pairing, details }: the person set four aesthetic sliders, reviewed what they mean and picked a color palette and a type pairing; Builder has saved their own set of tokens as design.theme custom in design.tokens, with sliders as design.sliders and their scorecard comments as design.overrides, so pass details, when given, on as the mockup\'s lookIdeas.',
    when: "The project's sample page is saved and the person is to choose how their app looks before its mockups.",
    unless:
      "The person already chose a design and has not asked to change it, or handed the look over.",
    fields: {},
  },
  writes: {
    // Every path ends with a whole set saved, since a mockup starts only from one.
    [VALUE.theme]: themeOf,
    [VALUE.tokens]: tokenSetsOf,
    // Kept beside the set they shaped, so a set of any other making clears them.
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
