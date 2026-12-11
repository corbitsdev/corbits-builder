import { text } from "./definition.ts";
import type { Draft } from "./guided.ts";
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
  if (step === "sliders" || step === "scorecard") {
    const { question, send, placeholder } = text.steps[step];
    return { question, label: send, placeholder, chip: undefined, clear: {} };
  }
  const { placeholder } = text.steps[step];
  const box = { question: undefined, label: null, placeholder };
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
