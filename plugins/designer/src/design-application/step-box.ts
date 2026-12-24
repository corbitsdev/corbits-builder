import { text } from "./definition.ts";
import { unsentComments, type Draft } from "./guided.ts";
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
    const { question, placeholder } = text.steps.sliders;
    return { question, label: null, placeholder, chip: undefined, clear: {} };
  }
  const { placeholder } = text.steps[step];
  const box = { question: undefined, label: null, placeholder };
  // The scorecard's comments show in the box's comments chip, as a document's do, so the step
  // adds no chip of its own; with comments to send, Send says so.
  if (step === "scorecard") {
    const label =
      unsentComments(draft).length === 0 ? null : text.steps.scorecard.send;
    return { ...box, label, chip: undefined, clear: {} };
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
    if (isPicked(draft.palette))
      chip = paletteById(draft.palette, draft.palettes).name;
    return { ...box, chip, clear: { palette: CLEARED } };
  }
  let chip: string | undefined;
  if (isPicked(draft.pairing)) chip = pairingById(draft.pairing).name;
  return { ...box, chip, clear: { pairing: CLEARED } };
}
