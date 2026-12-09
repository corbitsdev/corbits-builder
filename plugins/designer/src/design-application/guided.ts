/**
 * The steps of a way to a design of the person's own, read from the screen's draft. The host keeps
 * the draft for the tab, so a reload comes back to the step the draft is on with what was chosen.
 */
import { type } from "arktype";
import {
  startingValue,
  type DesignOverrides,
  type DesignSliders,
  type Position,
} from "../aesthetic/schema.ts";
import { AXES } from "../aesthetic/traits.ts";
import { CORNER_SLIDER } from "./palettes-and-pairings.ts";
import {
  CLEARED,
  fieldsOf,
  isPicked,
  Output,
  PATHS,
  type Path,
  type Step,
  type StepFill,
} from "./schema.ts";

type Answer = typeof Output.infer;
export type Draft = Partial<Answer>;

/** What Send does: answers the screen, or changes the draft, such as to move it to the next step. */
export type Sent = { answer: Answer } | { draft: Draft };

// The person's own design is one set they come back to, so it keeps one id across edits rather
// than leaving a set behind for every palette and pairing they tried.
export const CUSTOM_SET = "custom";

// The text fields a path change may clear; another path's sliders and scorecard stay behind, as
// the host keeps no draft whose object is emptied, and no answer takes them off their path.
const TEXT_FIELDS = ["design", "ideas", "palette", "pairing"] as const;

/** A scorecard with nothing added and no comments. */
export const NO_OVERRIDES: DesignOverrides = {
  also: [],
  comments: { comments: [], writing: null },
};

/** A guided path begun: its first step, the sliders at their suggested starting points and no comments. */
export const GUIDED_START: Draft = {
  ...pathChange("guided"),
  step: "sliders",
  sliders: { values: startingValue(AXES) },
  overrides: NO_OVERRIDES,
};

/** The change choosing a path makes: every other path's text cleared, its own kept. */
export function pathChange(path: Path): Draft {
  const change: Draft = { path };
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

/** The step the draft is on, on its own path; undefined on the designs. */
export function stepOf(draft: Draft): Step | undefined {
  return stepAt(draft, 0)?.[0];
}

/** The step after the draft's; undefined after the last, where Send answers. */
export function nextStep(draft: Draft): Step | undefined {
  return stepAt(draft, 1)?.[0];
}

/** The change Back makes: to the step before, or from the first back to the designs. */
export function backFrom(draft: Draft): Draft {
  const before = stepAt(draft, -1);
  if (before === undefined) return { step: CLEARED };
  return { step: before[0] };
}

/** Whether the person may go on from the draft's step with the field that step fills. */
export function canContinue(draft: Draft): boolean {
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

/** The answer a finished draft makes; undefined while a step still lacks its pick. */
export function finishedAnswer(draft: Draft): Answer | undefined {
  if (draft.path === undefined) return undefined;
  const candidate: Record<string, unknown> = { path: draft.path };
  if (isPicked(draft.details)) candidate["details"] = draft.details;
  for (const field of fieldsOf(draft.path)) {
    const value = draft[field];
    if (typeof value !== "string" || isPicked(value)) candidate[field] = value;
  }
  if ("sliders" in candidate && draft.sliders !== undefined)
    candidate["sliders"] = keptSliders(draft.sliders);
  const answer = Output(candidate);
  if (answer instanceof type.errors) return undefined;
  return answer;
}

// Words typed on the sliders are the notes beside them; on a later step, details for the design,
// added after what earlier steps gave, since the answer keeps one details text for the whole path.
function typedOn(draft: Draft, typed: string): Draft {
  if (typed === "") return {};
  if (stepOf(draft) === "sliders" && draft.sliders !== undefined)
    return { sliders: { ...draft.sliders, notes: typed } };
  if (!isPicked(draft.details)) return { details: typed };
  return { details: `${draft.details}\n${typed}` };
}

/**
 * What Send does on a step with the words typed, or undefined where the screen takes nothing:
 * words on the scorecard go to the coordinator as any reply would.
 */
export function sendOn(draft: Draft, words: string): Sent | undefined {
  const typed = words.trim();
  if (stepOf(draft) === "scorecard" && typed !== "") return undefined;
  if (!canContinue(draft)) return undefined;
  const change = typedOn(draft, typed);
  const next = nextStep(draft);
  if (next !== undefined) return { draft: { ...change, step: next } };
  const answer = finishedAnswer({ ...draft, ...change });
  if (answer === undefined) return undefined;
  return { answer };
}

/** The Friendly or Authority stop a custom set's corners come from: where the person left it, else its start. */
export function cornerStop({ sliders }: Draft): Position {
  if (sliders !== undefined) return sliders.values[CORNER_SLIDER];
  const axis = AXES.find(({ id }) => id === CORNER_SLIDER);
  if (axis === undefined) throw new Error(`No ${CORNER_SLIDER} slider`);
  return axis.start;
}
