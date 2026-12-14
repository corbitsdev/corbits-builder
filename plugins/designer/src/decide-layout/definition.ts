import { type } from "arktype";
import {
  defineScreen,
  type ProjectValues,
  type WrongField,
} from "@corbits-builder/plugin";
import { withWriting } from "@corbits-builder/plugin-ui/comments";
import {
  advise,
  type Advice,
  type NavigationReason,
  type RecordsReason,
} from "./advise.ts";
import type { LofiNavigation } from "./lofi-kit/navigation.types.ts";
import {
  Input,
  NOTE_SEPARATOR,
  Outline,
  Output,
  type RecordsLayout,
} from "./schema.ts";

type Answer = typeof Output.infer;
type Question = NonNullable<Answer["step"]>;

// These names must match the project values the manifest declares.
const OUTLINE = "requirements.outline";
const NAVIGATION = "layout.navigation";
const RECORDS = "layout.records";
const DETAILS = "layout.details";

// Keeps the refusal readable when a runaway outline fails at many paths at once.
const MAX_SUMMARY_LENGTH = 600;

const NOTHING_ASKED = advise({ mostlyOn: "computer", sections: [], lists: [] });

/** How a draft saves a pick the person removed. */
export const REMOVED = "";

export const text = {
  title: "Decide the layout",
  eyebrow: "Layout",
  hint: "Either would work for your app. Pick the one you prefer.",
  navigation: {
    ask: "How should people get around the app?",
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
        description: "Easier to read and tap, especially on a phone.",
      },
    } satisfies Record<RecordsLayout, { title: string; description: string }>,
  },
  reasons: {
    nestedPages:
      "Some of your sections have pages of their own, and a sidebar keeps those pages in view.",
    fewSections:
      "Your app has only a few top-level sections. A top bar fits them cleanly and leaves full width for your content.",
    manySections:
      "A sidebar fits all your sections cleanly and leaves room to grow without crowding the top bar.",
    compared:
      "Most of your lists are for finding or comparing items, so a table fits.",
    browsed:
      "At least half of your lists show items one at a time, so cards give each one room.",
  } satisfies Record<NavigationReason | RecordsReason, string>,
  recommended: "Recommended",
  enlarge: (title: string) => `Enlarge ${title}`,
  commentOn: (title: string) => `Comment on ${title}`,
  pin: (number: number, title: string) =>
    `Comment ${String(number)} on ${title}`,
  comment: "Comment",
  cancel: "Cancel",
  remove: "Remove",
  comments: (count: number) => {
    if (count === 1) return "1 comment";
    return `${String(count)} comments`;
  },
  // The designer reads this line in the answer's details, without the diagram.
  commentLine: (title: string, words: string) =>
    `On the ${title} diagram: ${words}`,
  back: "Back",
  placeholder: "Add more details…",
  asked: "Which layout?",
  added: "You added",
  refused: {
    noOutline: {
      problem:
        "The product requirements hold no outline of the app, so there is nothing to base the layout questions on.",
      otherwise:
        "Start the mockups without decide-layout, or save the product requirements again with their outline as requirements.outline.",
    },
    unfit: {
      problem: (summary: string) =>
        `The outline saved with the product requirements does not fit: ${summary}`,
      otherwise:
        "Start the mockups without decide-layout, or save the product requirements again with an outline as requirements.outline that fits.",
    },
    nothingToAsk: {
      problem:
        "The app's outline leaves no layout question worth asking the person.",
      otherwise: "Start the mockups without decide-layout.",
    },
  },
};

export function chosen(output: Answer) {
  const titles: string[] = [];
  const navigation = madeOf(output.navigation);
  if (navigation !== undefined)
    titles.push(text.navigation.options[navigation].title);
  const records = madeOf(output.records);
  if (records !== undefined) titles.push(text.records.options[records].title);
  return titles.join(", ");
}

// The host stores any JSON as the outline, so this checks it.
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
  // planStepRefusal in apps/server/src/plugin-host/coordinator.ts checks a plan's step with no project
  // values. screenRefusal there passes every declared read, saved or not. So only a plan step
  // leaves the outline out.
  return !Object.hasOwn(project, OUTLINE);
}

function answerOf(asked: Advice, draft: Partial<Answer>): Answer | undefined {
  const answer: Answer = {};
  if (asked.navigation !== null) {
    const navigation = madeOf(draft.navigation);
    if (navigation === undefined) return undefined;
    answer.navigation = navigation;
  }
  if (asked.records !== null) {
    const records = madeOf(draft.records);
    if (records === undefined) return undefined;
    answer.records = records;
  }
  const details = detailsOf(draft);
  if (details !== "") answer.details = details;
  return answer;
}

function detailsOf({ notes }: Partial<Answer>): string {
  const typed: string[] = [];
  if (notes?.navigation !== undefined) typed.push(notes.navigation);
  if (notes?.records !== undefined) typed.push(notes.records);
  return typed.join(NOTE_SEPARATOR);
}

function notedOn(
  draft: Partial<Answer>,
  question: Question,
  words: string,
): Partial<Answer> {
  const lines: string[] = [];
  const typed = words.trim();
  if (typed !== "") lines.push(typed);
  const saved = draft.comments?.[question];
  // Words still in an open comment box go too, so a Send while it is open loses nothing.
  if (saved !== undefined)
    for (const comment of withWriting(saved))
      lines.push(text.commentLine(comment.label, comment.text));
  const note = lines.join(NOTE_SEPARATOR);
  if (note === "") {
    if (draft.notes?.[question] === undefined) return {};
    const notes = { ...draft.notes };
    delete notes[question];
    return { notes };
  }
  return { notes: { ...draft.notes, [question]: note } };
}

function answeredBy(pick: Partial<Answer>): Question {
  if (pick.navigation !== undefined) return "navigation";
  return "records";
}

/**
 * Words written about an earlier pick no longer apply to a new one. A comment names the diagram it
 * is on, so the comments on the new pick stay.
 */
export function pickedOn(
  draft: Partial<Answer>,
  pick: Partial<Answer>,
): Partial<Answer> {
  const question = answeredBy(pick);
  if (draft[question] === pick[question]) return pick;
  const change: Partial<Answer> = { ...pick };
  if (draft.notes !== undefined) {
    const notes = { ...draft.notes };
    delete notes[question];
    change.notes = notes;
  }
  const saved = draft.comments?.[question];
  if (saved !== undefined)
    change.comments = {
      ...draft.comments,
      [question]: {
        comments: saved.comments.filter(
          (comment) => comment.target === pick[question],
        ),
        writing: null,
      },
    };
  return change;
}

export function sendOn(
  asked: Advice,
  draft: Partial<Answer>,
  pick: Partial<Answer>,
  words: string,
): { answer: Answer } | { draft: Partial<Answer> } {
  const question = answeredBy(pick);
  const change = { ...pick, ...notedOn(draft, question, words) };
  if (question === "navigation" && asked.records !== null)
    return { draft: { ...change, step: "records" } };
  const answer = answerOf(asked, { ...draft, ...change });
  if (answer === undefined)
    throw new Error("decide-layout sent before every question had a pick");
  return { answer };
}

/** A draft kept before steps were saved has no step, so it opens on navigation. */
export function questionOf(asked: Advice, draft: Partial<Answer>): Question {
  if (asked.records === null) return "navigation";
  if (asked.navigation === null) return "records";
  if (draft.step === "records" && madeOf(draft.navigation) !== undefined)
    return "records";
  return "navigation";
}

function madeOf<Id extends string>(
  saved: Id | typeof REMOVED | undefined,
): Id | undefined {
  if (saved === REMOVED) return undefined;
  return saved;
}

export function shownPick<Id extends string>(
  saved: Id | typeof REMOVED | undefined,
  recommended: Id,
): Id | null {
  if (saved === REMOVED) return null;
  if (saved === undefined) return recommended;
  return saved;
}

export function recordsNavigation(
  asked: Advice,
  draft: Partial<Answer>,
): LofiNavigation {
  const picked = madeOf(draft.navigation);
  if (picked !== undefined) return picked;
  if (asked.navigation !== null) return asked.navigation.id;
  return asked.unpickedNavigation;
}

export default defineScreen({
  // A card in the prompt box is too small to show two layouts side by side.
  places: {
    "main-pane": {},
    "prompt-box": { size: "sm" },
  },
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
      'Asks the person how the app\'s screens are laid out, before its mockups: a sidebar or a top bar between its sections, and a table or cards for its lists of records, each with a recommendation from the requirements\' outline. It asks only what the outline leaves open. The answer is { navigation: "sidebar" | "top-bar", records: "table" | "cards", details }, holding only the questions asked, with details when the person added words.',
    when: "The product requirements are filed and mockups are about to start, first or new ones. The answer shapes the mockups started after it; filed designs keep their layout.",
    unless:
      "The person already settled the layout and has not asked to change it, wants mockups straight away, or the app is one screen with no lists.",
    fields: {},
  },
  writes: {
    [NAVIGATION]: (output) => output.navigation,
    [RECORDS]: (output) => output.records,
    // An answer without words clears the last answer's, which no longer go with the picks.
    [DETAILS]: (output) => {
      if (output.details === undefined) return null;
      return output.details;
    },
  },
});
