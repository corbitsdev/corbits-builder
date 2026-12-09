import { type } from "arktype";
import {
  defineScreen,
  type ProjectValues,
  type WrongField,
} from "@corbits-builder/plugin";
import {
  advise,
  type Advice,
  type NavigationReason,
  type RecordsReason,
} from "./advise.ts";
import type { LofiNavigation } from "./lofi-kit/navigation.types.ts";
import { Input, Outline, Output, type RecordsLayout } from "./schema.ts";

type Answer = typeof Output.infer;

// The project values, by the names the manifest declares, that the screen reads and saves.
const OUTLINE = "requirements.outline";
const NAVIGATION = "layout.navigation";
const RECORDS = "layout.records";

// Keeps the refusal readable when a runaway outline fails at many paths at once.
const MAX_SUMMARY_LENGTH = 600;

const NOTHING_ASKED = advise({ mostlyOn: "computer", sections: [], lists: [] });

export const text = {
  title: "Decide the layout",
  hint: "I picked a layout that fits your app. Choose what suits you.",
  navigation: {
    ask: "How do people move between sections?",
    options: {
      sidebar: {
        title: "Sidebar",
        description: "Shows every section at once, with room to add more.",
      },
      "top-bar": {
        title: "Top bar",
        description: "Leaves the full width of the screen for your content.",
      },
    } satisfies Record<LofiNavigation, { title: string; description: string }>,
  },
  records: {
    ask: "How should lists look?",
    options: {
      table: {
        title: "Table",
        description: "Rows you can compare and sort.",
      },
      cards: {
        title: "Cards",
        description: "One card per item, easy to read and tap.",
      },
    } satisfies Record<RecordsLayout, { title: string; description: string }>,
  },
  reasons: {
    nestedPages:
      "Some of your sections have pages of their own, and a sidebar keeps those pages in view.",
    fewSections:
      "Your app has a few sections and none has pages of its own, so a top bar holds them all and leaves the full width for your content.",
    manySections:
      "Your app has enough sections that a top bar could run out of room across the top as you add more, and a sidebar has room for them all.",
    compared:
      "Most of your lists are for finding or comparing items, so a table fits.",
    browsed:
      "At least half of your lists show items one at a time, so cards give each one room.",
  } satisfies Record<NavigationReason | RecordsReason, string>,
  recommended: "Recommended",
  missing: "Answer each question to continue.",
  use: "Choose this layout",
  saving: "Saving the layout…",
  asked: "Which layout?",
  refused: {
    noOutline: {
      problem:
        "The product requirements hold no outline of the app, so there is nothing to base the layout questions on.",
      otherwise:
        "Do not open decide-layout; start the mockups without it, or have the writer revise the product requirements so they save an outline.",
    },
    unfit: {
      problem: (summary: string) =>
        `The outline saved with the product requirements does not fit: ${summary}`,
      otherwise:
        "Do not open decide-layout; start the mockups without it, or have the writer revise the product requirements with what does not fit so they save an outline that does.",
    },
    nothingToAsk: {
      problem:
        "The app's outline leaves no layout question worth asking the person.",
      otherwise: "Do not open decide-layout; start the mockups instead.",
    },
  },
};

/** What the person picked, as the conversation's map and the settled card say it. */
export function chosen(output: Answer) {
  const titles: string[] = [];
  if (output.navigation !== undefined)
    titles.push(text.navigation.options[output.navigation].title);
  if (output.records !== undefined)
    titles.push(text.records.options[output.records].title);
  return titles.join(", ");
}

// The questions worth asking about the app, or why the screen cannot open: the host stores any JSON
// as the outline, so it is checked here.
function asking(project: ProjectValues): Advice | WrongField {
  const saved = project[OUTLINE];
  if (saved === undefined) return { field: OUTLINE, ...text.refused.noOutline };
  const outline = Outline(saved);
  if (outline instanceof type.errors)
    return {
      field: OUTLINE,
      problem: text.refused.unfit.problem(
        outline.summary.slice(0, MAX_SUMMARY_LENGTH),
      ),
      otherwise: text.refused.unfit.otherwise,
    };
  const advice = advise(outline);
  if (advice.navigation === null && advice.records === null)
    return { field: OUTLINE, ...text.refused.nothingToAsk };
  return advice;
}

function heldOnPlan(project: ProjectValues) {
  // planStepRefusal in packages/plugin-host/src/coordinator.ts checks a plan's screen step with no
  // project values at all, while screenRefusal there passes every declared read, saved or not, so
  // only a plan holding the step leaves the outline out.
  return !Object.hasOwn(project, OUTLINE);
}

/** The answer to send once every question asked has a pick, holding only those picks. */
export function answerOf(
  asked: Advice,
  draft: Partial<Answer>,
): Answer | undefined {
  const answer: Answer = {};
  if (asked.navigation !== null) {
    if (draft.navigation === undefined) return undefined;
    answer.navigation = draft.navigation;
  }
  if (asked.records !== null) {
    if (draft.records === undefined) return undefined;
    answer.records = draft.records;
  }
  return answer;
}

/**
 * The navigation the records diagrams draw: the person's pick, else the one recommended, else the
 * one the mockups draw when nobody picks.
 */
export function recordsNavigation(
  asked: Advice,
  draft: Partial<Answer>,
): LofiNavigation {
  if (draft.navigation !== undefined) return draft.navigation;
  if (asked.navigation !== null) return asked.navigation.id;
  return asked.unpickedNavigation;
}

export default defineScreen({
  // Over the page, so each question's two layouts stand side by side with the reason under the one
  // recommended; a card in the prompt box is too narrow and short for them.
  places: { "main-pane": {}, "prompt-box": { size: "sm" } },
  input: Input,
  output: Output,
  validate: (_input, _data, project) => {
    if (heldOnPlan(project)) return [];
    const asked = asking(project);
    if ("field" in asked) return [asked];
    return [];
  },
  prepare: (_input, _data, project) => {
    if (heldOnPlan(project)) return NOTHING_ASKED;
    const asked = asking(project);
    // validate refuses this project first, so the host never prepares it.
    if ("field" in asked) throw new Error(asked.problem);
    return asked;
  },
  describe: {
    says: {
      label: () => "Decide the layout",
      chose: chosen,
    },
    summary:
      'Asks the person how the app\'s screens are laid out before its mockups: a sidebar or a top bar to move between its sections, and a table or cards for its lists of records, each with a recommendation drawn from the requirements\' outline. It asks only the questions the outline makes worth asking. Builder reads the outline itself; pass nothing. The answer is { navigation: "sidebar" | "top-bar", records: "table" | "cards" }, holding only the questions asked, and Builder has then saved them as layout.navigation and layout.records.',
    when: "The product requirements are filed and mockups are about to start, the first ones or new ones after a design is filed. An answer shapes only the mockups started after it, not the designs already filed.",
    unless:
      "The person already said how the app's screens are laid out and has not asked to change it, they asked for mockups straight away, or the app is one screen with no lists, as many phone apps are.",
    fields: {},
  },
  writes: {
    [NAVIGATION]: (output) => output.navigation,
    [RECORDS]: (output) => output.records,
  },
});
