/**
 * The inspiration question in the prompt box, read from the screen's draft. A quick design picked
 * is the first way chosen, so a card and the first option move together; the other ways clear the
 * pick, since a chip saying "Use …" beside them would send what the person moved away from.
 */
import { text } from "./definition.ts";
import { GUIDED_START, type Draft, type Sent } from "./guided.ts";
import { quickDesignById, type QuickDesign } from "./quick-designs.ts";

export type Way = NonNullable<Draft["path"]>;

/** What the prompt box shows for the draft so far. */
export type Asking = {
  /** The way picked in the question; undefined while none is. */
  chosen: Way | undefined;
  options: { id: Way; label: string; description: string }[];
  placeholder: string;
  /** The chip's words while a quick design is picked. */
  chip: string | undefined;
  /** Send's label for a way that sends with nothing typed and shows no chip. */
  label: string | null;
};

/** The quick design picked, if the draft is on that way and holds one. */
export function pickedOf(draft: Draft): QuickDesign | undefined {
  if (draft.path !== "quick" || draft.design === undefined) return undefined;
  return quickDesignById(draft.design);
}

export function askingOf(draft: Draft): Asking {
  const picked = pickedOf(draft);
  const { quick, guided, inspiration } = text.ask.options;
  let description = quick.description;
  let placeholder = text.describe;
  let chip: string | undefined;
  if (picked !== undefined) {
    description = quick.picked(picked.name);
    placeholder = text.addDetails;
    chip = text.use(picked.name);
  }
  let label: string | null = null;
  if (draft.path === "guided") label = text.guide;
  return {
    chosen: draft.path,
    options: [
      { id: "quick", label: quick.label, description },
      { id: "guided", ...guided },
      { id: "inspiration", ...inspiration },
    ],
    placeholder,
    chip,
    label,
  };
}

/**
 * What Send does with the words typed, or undefined where the screen takes nothing: Send stays off
 * with an empty box, and typed words go to the coordinator as any reply would. Asking to be guided,
 * or giving ideas, begins that way's steps rather than answering.
 */
export function answerOf(draft: Draft, words: string): Sent | undefined {
  const typed = words.trim();
  const picked = pickedOf(draft);
  if (picked !== undefined) {
    if (typed === "") return { answer: { path: "quick", design: picked.id } };
    return { answer: { path: "quick", design: picked.id, details: typed } };
  }
  if (draft.path === "guided") {
    if (typed === "") return { draft: GUIDED_START };
    return undefined;
  }
  if (draft.path === "quick" || typed === "") return undefined;
  // The empty design keeps the draft one the host holds, as on the guided way.
  return {
    draft: { path: "inspiration", design: "", ideas: typed, step: "color" },
  };
}
