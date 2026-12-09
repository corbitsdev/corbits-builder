/** What the prompt box shows on each step of a way to a design of the person's own. */
import { text } from "./definition.ts";
import type { Draft } from "./guided.ts";
import { pairingById, paletteById } from "./palettes-and-pairings.ts";
import { CLEARED, isPicked, type Step } from "./schema.ts";

export type StepBox = {
  /** The question above the typing row; undefined on a step that asks none. */
  question: string | undefined;
  /** Send's label with nothing typed; null where Send sends only words or a pick. */
  label: string | null;
  placeholder: string;
  /** The chip for the step's pick; undefined while nothing is picked. */
  chip: string | undefined;
  /** The draft change the chip's cross makes. */
  clear: Draft;
};

export function stepBoxOf(step: Step, draft: Draft): StepBox {
  if (step === "sliders" || step === "scorecard") {
    const { question, send, placeholder } = text.steps[step];
    return { question, label: send, placeholder, chip: undefined, clear: {} };
  }
  const { placeholder } = text.steps[step];
  const box = { question: undefined, label: null, placeholder };
  if (step === "color") {
    let chip: string | undefined;
    if (isPicked(draft.palette)) chip = paletteById(draft.palette).name;
    return { ...box, chip, clear: { palette: CLEARED } };
  }
  let chip: string | undefined;
  if (isPicked(draft.pairing)) chip = pairingById(draft.pairing).name;
  return { ...box, chip, clear: { pairing: CLEARED } };
}
