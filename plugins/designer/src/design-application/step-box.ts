import { text } from "./definition.ts";
import { NO_OVERRIDES, unsentComments, type Draft } from "./guided.ts";
import { pairingById, paletteById } from "./palettes-and-pairings.ts";
import { CLEARED, isPicked, type Step } from "./schema.ts";

export type StepBox = {
  question: string | undefined;
  label: string | null;
  placeholder: string;
  chip: string | undefined;
  clear: Draft;
};

export function stepBoxOf(step: Step, draft: Draft): StepBox {
  if (step === "sliders") {
    const { question, send, placeholder } = text.steps.sliders;
    return { question, label: send, placeholder, chip: undefined, clear: {} };
  }
  const { placeholder } = text.steps[step];
  const box = { question: undefined, label: null, placeholder };
  if (step === "scorecard") {
    const count = unsentComments(draft).length;
    if (count === 0) return { ...box, chip: undefined, clear: {} };
    const { send, comments } = text.steps.scorecard;
    const { overrides = NO_OVERRIDES } = draft;
    const clear = {
      overrides: { ...overrides, comments: NO_OVERRIDES.comments },
    };
    return { ...box, label: send, chip: comments(count), clear };
  }
  // The pick shows as the chosen card, but the person's ideas show only in this chip. Dropping
  // the ideas goes back to the question that asks for them.
  if (isPicked(draft.ideas))
    return {
      ...box,
      chip: draft.ideas,
      clear: { ideas: CLEARED, step: CLEARED },
    };
  if (step === "color") {
    let chip: string | undefined;
    if (isPicked(draft.palette)) chip = paletteById(draft.palette).name;
    return { ...box, chip, clear: { palette: CLEARED } };
  }
  let chip: string | undefined;
  if (isPicked(draft.pairing)) chip = pairingById(draft.pairing).name;
  return { ...box, chip, clear: { pairing: CLEARED } };
}
