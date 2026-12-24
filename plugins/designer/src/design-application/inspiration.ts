import type { InspirationCard } from "../aesthetic/schema.ts";
import { text } from "./definition.ts";
import { openingOn, pathChange, type Draft, type Sent } from "./guided.ts";
import { designById } from "./made-palettes.ts";
import type { QuickDesign } from "./quick-designs.ts";
import { isPicked, MAX_WORDS_LENGTH, type Path } from "./schema.ts";

// A picked card is the quick way, so a card and the first option move together. The other ways
// clear the pick, so a "Use …" chip never sends a design the person left.

export type Asking = {
  chosen: Path | undefined;
  options: { id: Path; label: string; description: string }[];
  placeholder: string;
  chip: string | undefined;
  label: string | null;
};

export function pickedOf(draft: Draft): QuickDesign | undefined {
  if (draft.path !== "quick" || draft.design === undefined) return undefined;
  return designById(draft.design, draft.palettes);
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
  // The way taken rides in the prompt box as a chip, as a picked quick design does.
  if (draft.path === "guided") chip = guided.chip;
  if (draft.path === "inspiration") {
    chip = inspiration.chip;
    placeholder = inspiration.placeholder;
  }
  let label: string | null = null;
  if (draft.path === "guided") label = text.guide;
  return {
    chosen: draft.path,
    options: [
      { id: "quick", label: quick.label, description },
      { id: "guided", label: guided.label, description: guided.description },
      {
        id: "inspiration",
        label: inspiration.label,
        description: inspiration.description,
      },
    ],
    placeholder,
    chip,
    label,
  };
}

// Words typed before a way is picked go to chat, unless materials are attached. The guided way begins
// its steps. Picked inspiration answers as typed, unless a palette is set that answering would drop.
// Files attached in the prompt box are inspiration, with or without words.
export function answerOf(
  draft: Draft,
  words: string,
  inspiration?: readonly InspirationCard[],
  attachedNow = false,
): Sent | undefined {
  const typed = words.trim().slice(0, MAX_WORDS_LENGTH);
  const picked = pickedOf(draft);
  if (picked !== undefined) {
    const { palettes } = draft;
    return {
      answer: {
        path: "quick",
        design: picked.id,
        ...(palettes !== undefined && { palettes }),
        ...(typed !== "" && { details: typed }),
      },
    };
  }
  if (draft.path === "guided") {
    if (typed === "")
      return { draft: openingOn(draft, "sliders", inspiration) };
    return undefined;
  }
  const ideas = typed === "" && attachedNow ? text.sharedFiles : typed;
  const inspired = attachedNow || draft.path === "inspiration";
  if (ideas === "" || (draft.path === "quick" && !inspired)) return undefined;
  const attached = inspiration?.some(
    (card) => card.source === "inspiration" && card.materialNames !== undefined,
  );
  if (!inspired && attached !== true) return undefined;
  if (inspired && !isPicked(draft.palette))
    return { answer: { path: "inspiration", ideas } };
  let change: Draft = {};
  if (draft.path !== "inspiration") change = pathChange("inspiration");
  return {
    draft: { ...change, ...openingOn(draft, "color"), ideas },
  };
}
