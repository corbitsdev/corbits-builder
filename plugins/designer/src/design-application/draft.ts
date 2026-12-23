import { type } from "arktype";
import { withWriting } from "@corbits-builder/plugin-ui/comments";
import {
  MAX_NOTES_LENGTH,
  startingValue,
  type DesignOverrides,
  type DesignSliders,
  type InspirationCard,
  type SliderValues,
} from "../aesthetic/schema.ts";
import { commentsOnCards, SLIDERS } from "../aesthetic/traits.ts";
import {
  pairings,
  palettes,
  composeSet,
  pairingById,
  paletteById,
  type Pairing,
} from "./look/palettes-and-pairings.ts";
import { recommendedOn } from "./look/recommendation.ts";
import {
  CLEARED,
  fieldsOf,
  isPicked,
  MAX_WORDS_LENGTH,
  Output,
  PATHS,
  type Path,
  type Step,
  type StepFill,
} from "./schema.ts";
import {
  fromTokenFile,
  type Look,
} from "@corbits-builder/schemas/theme-tokens";

type Answer = typeof Output.infer;
export type Draft = Partial<Answer>;

export type Sent = { answer: Answer } | { draft: Draft };

// One id across edits, so each palette and pairing the person tries leaves no set behind.
export const CUSTOM_SET = "custom";

// A path change clears only text fields. The host keeps no draft with an emptied object, and no
// answer off the guided path takes the sliders or scorecard.
const TEXT_FIELDS = ["design", "ideas", "palette", "pairing"] as const;

export const NO_OVERRIDES: DesignOverrides = {
  inspiration: [],
  comments: { comments: [], writing: null },
};

export function withoutInspirationImages(
  overrides: DesignOverrides,
): DesignOverrides {
  let changed = false;
  const inspiration = overrides.inspiration.map((card) => {
    if (card.source !== "inspiration" || card.images === undefined) return card;
    changed = true;
    const { images: _images, ...rest } = card;
    return rest;
  });
  if (!changed) return overrides;
  return { ...overrides, inspiration };
}

export function overridesOf(
  inspiration?: readonly InspirationCard[],
): DesignOverrides {
  if (inspiration === undefined || inspiration.length === 0)
    return NO_OVERRIDES;
  return withoutInspirationImages({
    inspiration: [...inspiration],
    comments: { comments: [], writing: null },
  });
}

export const GUIDED_START: Draft = {
  ...pathChange("guided"),
  step: "sliders",
  sliders: slidersOf({}),
  overrides: NO_OVERRIDES,
};

export function pathChange(path: Path): Draft {
  const change: Draft = { path, notes: {} };
  const own = new Set<string>(fieldsOf(path));
  for (const field of TEXT_FIELDS) if (!own.has(field)) change[field] = CLEARED;
  return change;
}

function stepAt(draft: Draft, by: number): StepFill | undefined {
  if (draft.path === undefined) return undefined;
  const steps: readonly StepFill[] = PATHS[draft.path].steps;
  const at = steps.findIndex(([step]) => step === draft.step);
  if (at === -1) return undefined;
  return steps[at + by];
}

export function stepOf(draft: Draft): Step | undefined {
  return stepAt(draft, 0)?.[0];
}

export function backFrom(draft: Draft): Draft {
  const before = stepAt(draft, -1);
  if (before === undefined) return { step: CLEARED };
  return { step: before[0] };
}

// Only the guided path uses sliders; switching to inspiration leaves draft.sliders untouched.
export function guidedSlidersOf(draft: Draft): SliderValues | undefined {
  if (draft.path !== "guided") return undefined;
  return draft.sliders?.values;
}

// A step opens on an option, so a preview shows and Send takes the option it shows.
export function openingOn(
  draft: Draft,
  step: Step,
  inspiration?: readonly InspirationCard[],
): Draft {
  if (step === "sliders")
    return {
      step,
      sliders: slidersOf(draft),
      overrides: draft.overrides ?? overridesOf(inspiration),
    };
  const sliders = guidedSlidersOf(draft);
  if (step === "color" && !isPicked(draft.palette)) {
    const recommended = recommendedOn("palette", { ...draft, sliders });
    return { step, palette: recommended?.id ?? firstId(palettes) };
  }
  if (step === "typography" && !isPicked(draft.pairing)) {
    const recommended = recommendedOn("pairing", { ...draft, sliders });
    return { step, pairing: recommended?.id ?? firstId(pairings) };
  }
  return { step };
}

function firstId(options: readonly { id: string }[]): string {
  const [first] = options;
  if (first === undefined) throw new Error("There are no options to open on");
  return first.id;
}

function canContinue(draft: Draft): boolean {
  const on = stepAt(draft, 0);
  if (on === undefined) return false;
  const filled = draft[on[1]];
  if (typeof filled === "string") return isPicked(filled);
  return filled !== undefined;
}

// An emptied notes box leaves "" in the draft, which the saved value does not admit.
function keptSliders({ values, notes }: DesignSliders): DesignSliders {
  if (notes === undefined || notes === "") return { values };
  return { values, notes };
}

function finishedAnswer(draft: Draft, details = notesOf(draft)) {
  if (draft.path === undefined) return undefined;
  const candidate: Record<string, unknown> = { path: draft.path };
  if (details !== "") candidate["details"] = details;
  for (const field of fieldsOf(draft.path)) {
    const value = draft[field];
    if (typeof value !== "string" || isPicked(value)) candidate[field] = value;
  }
  if ("sliders" in candidate && draft.sliders !== undefined)
    candidate["sliders"] = keptSliders(draft.sliders);
  if ("overrides" in candidate && draft.overrides !== undefined)
    candidate["overrides"] = withoutInspirationImages(draft.overrides);
  const answer = Output(candidate);
  if (answer instanceof type.errors) return undefined;
  return answer;
}

// The answer holds one details text for the whole path.
function notesOf({ notes }: Draft): string {
  const typed: string[] = [];
  if (notes?.color !== undefined) typed.push(notes.color);
  if (notes?.typography !== undefined) typed.push(notes.typography);
  return typed.join("\n").slice(0, MAX_WORDS_LENGTH);
}

/** The comments Send would carry, with the words still in an open comment box. */
export function unsentComments({ overrides = NO_OVERRIDES }: Draft) {
  return [...withWriting(commentsOnCards(overrides))];
}

// Words typed again on a step after Back replace that step's note, so they do not repeat.
function typedOn(draft: Draft, words: string): Draft {
  const typed = words.slice(0, MAX_NOTES_LENGTH);
  const step = stepOf(draft);
  if (typed === "") return {};
  if (step !== "color" && step !== "typography") return {};
  return { notes: { ...draft.notes, [step]: typed } };
}

export function sendOn(
  draft: Draft,
  words: string,
  attached = false,
): Sent | undefined {
  const typed = words.trim();
  if (!canContinue(draft)) return undefined;
  const step = stepOf(draft);
  // Words typed or files attached on the sliders step go to chat instead of advancing.
  if (step === "sliders" && (typed !== "" || attached)) return undefined;
  if (step === "scorecard") {
    const comments = unsentComments(draft);
    if (typed === "" && comments.length === 0) return undefined;
    const { overrides = NO_OVERRIDES } = draft;
    const answer = finishedAnswer(
      {
        ...draft,
        path: "guided-feedback",
        overrides: { ...overrides, comments: { comments, writing: null } },
      },
      typed.slice(0, MAX_WORDS_LENGTH),
    );
    return answer === undefined ? undefined : { answer };
  }
  const change = typedOn(draft, typed);
  const next = stepAt(draft, 1);
  if (next !== undefined)
    return { draft: { ...change, ...openingOn(draft, next[0]) } };
  const answer = finishedAnswer({ ...draft, ...change });
  if (answer === undefined) return undefined;
  return { answer };
}

// The sliders start at their suggested stops until the person moves one.
export function slidersOf({ sliders }: Draft): DesignSliders {
  if (sliders !== undefined) return sliders;
  return { values: startingValue(SLIDERS) };
}

export type Part = {
  inspiration?: readonly InspirationCard[] | undefined;
  draft: Draft;
  setDraft: (change: Draft) => void;
  submit: (answer: typeof Output.infer) => Promise<boolean>;
  submitting: boolean;
};

export function sendTo({ submit, setDraft }: Part, sent: Sent | undefined) {
  if (sent === undefined) return false;
  if ("answer" in sent) return submit(sent.answer);
  setDraft(sent.draft);
  return true;
}

// The preview shows the first pairing until one is picked.
function pairingOf(draft: Draft): Pairing {
  if (isPicked(draft.pairing)) return pairingById(draft.pairing);
  const [first] = pairings;
  if (first === undefined) throw new Error("There are no pairings");
  return first;
}

export function lookOf(draft: Draft): Look | undefined {
  if (!isPicked(draft.palette)) return undefined;
  return fromTokenFile(
    composeSet(
      paletteById(draft.palette),
      pairingOf(draft),
      guidedSlidersOf(draft),
    ),
  );
}

export function homeOf(draft: Draft): "light" | "dark" | undefined {
  if (!isPicked(draft.palette)) return undefined;
  return paletteById(draft.palette).home;
}
