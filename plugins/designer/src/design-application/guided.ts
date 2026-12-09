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
import { Output, type Step } from "./schema.ts";

type Answer = typeof Output.infer;
export type Draft = Partial<Answer>;

/** What Send does: answers the screen, or changes the draft, such as to move it to the next step. */
export type Sent = { answer: Answer } | { draft: Draft };

// The person's own design is one set they come back to, so it keeps one id across edits rather
// than leaving a set behind for every palette and pairing they tried.
export const CUSTOM_SET = "custom";

// The steps of each way, in order; the screen answers after the last.
const STEPS_OF: Readonly<Record<Answer["path"], readonly Step[]>> = {
  quick: [],
  inspiration: ["color", "typography"],
  guided: ["sliders", "scorecard", "color", "typography"],
};

// The fields an answer takes from a finished draft; the step stays behind.
const ANSWER_FIELDS = [
  "path",
  "design",
  "details",
  "ideas",
  "overrides",
  "palette",
  "pairing",
] as const;

/** A scorecard with nothing added and no comments. */
export const NO_OVERRIDES: DesignOverrides = {
  also: [],
  comments: { comments: [], writing: null },
};

/** A guided path begun: its first step, the sliders at their suggested starting points and no comments. */
export const GUIDED_START: Draft = {
  path: "guided",
  // The host keeps a draft only while its faults are patterns, and an empty design is one, so a
  // draft whose fields all fit is never refused whole as an answer and dropped.
  design: "",
  step: "sliders",
  sliders: { values: startingValue(AXES) },
  overrides: NO_OVERRIDES,
};

/** An id the draft holds is picked unless it was cleared, which leaves it empty. */
export const isPicked = (id: string | undefined): id is string =>
  id !== undefined && id !== "";

/** The step the draft is on, on its own path; undefined on the designs. */
export function stepOf(draft: Draft): Step | undefined {
  if (draft.path === undefined) return undefined;
  return STEPS_OF[draft.path].find((step) => step === draft.step);
}

function stepAt(draft: Draft, by: number): Step | undefined {
  const step = stepOf(draft);
  if (draft.path === undefined || step === undefined) return undefined;
  const steps = STEPS_OF[draft.path];
  return steps[steps.indexOf(step) + by];
}

/** The step after the draft's; undefined after the last, where Send answers. */
export function nextStep(draft: Draft): Step | undefined {
  return stepAt(draft, 1);
}

/** The change Back makes: to the step before, or from the first back to the designs. */
export function backFrom(draft: Draft): Draft {
  const before = stepAt(draft, -1);
  if (before === undefined) return { step: "" };
  return { step: before };
}

/** Whether the person may go on from the draft's step with what they chose so far. */
export function canContinue(draft: Draft): boolean {
  const step = stepOf(draft);
  if (step === "color") return isPicked(draft.palette);
  if (step === "typography") return isPicked(draft.pairing);
  // The suggested starting points and a scorecard with no comments are each an answer already.
  return step !== undefined;
}

// An emptied notes box leaves "" in the draft, which the saved value does not admit.
function keptSliders({ values, notes }: DesignSliders): DesignSliders {
  if (notes === undefined || notes === "") return { values };
  return { values, notes };
}

/** The answer a finished draft makes; undefined while a step still lacks its pick. */
export function finishedAnswer(draft: Draft): Answer | undefined {
  const candidate: Record<string, unknown> = {};
  for (const field of ANSWER_FIELDS) {
    const value = draft[field];
    if (value !== undefined && value !== "") candidate[field] = value;
  }
  if (draft.sliders !== undefined)
    candidate["sliders"] = keptSliders(draft.sliders);
  const answer = Output(candidate);
  if (answer instanceof type.errors) return undefined;
  return answer;
}

// Words typed on the sliders are the notes beside them; on a later step, details for the design.
function typedOn(draft: Draft, typed: string): Draft {
  if (typed === "") return {};
  if (stepOf(draft) === "sliders" && draft.sliders !== undefined)
    return { sliders: { ...draft.sliders, notes: typed } };
  return { details: typed };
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
