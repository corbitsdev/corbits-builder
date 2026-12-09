import type { ReactNode } from "react";
import { ChoiceCards } from "../choice-cards.tsx";
import { QuickDesignCard } from "./quick-design-card.tsx";

export type QuickPickItem<Id extends string = string> = {
  readonly id: Id;
  readonly name: string;
  readonly preview: ReactNode;
};

export type QuickPickWords = {
  /** Names the set of designs for assistive tech. */
  readonly label: string;
};

export type QuickPickProps<Id extends string = string> = {
  words: QuickPickWords;
  designs: readonly QuickPickItem<Id>[];
  selectedDesignId: Id | null;
  onSelectDesign?: ((id: Id | null) => void) | undefined;
  disabled?: boolean | undefined;
};

/**
 * The design chosen once one is pressed. Pressing the chosen one again lets it go, since taking a
 * quick design is optional.
 */
export function pressedDesign<Id extends string>(
  chosen: Id | null,
  pressed: Id,
): Id | null {
  if (pressed === chosen) return null;
  return pressed;
}

/** Quick Pick: ready-made designs as cards, one of which the person may take whole. */
export function QuickPick<Id extends string = string>({
  words,
  designs,
  selectedDesignId,
  onSelectDesign,
  disabled = false,
}: QuickPickProps<Id>) {
  return (
    <ChoiceCards
      label={words.label}
      options={designs.map((design) => ({ ...design, label: design.name }))}
      choice={selectedDesignId}
      onChoose={(id) => onSelectDesign?.(pressedDesign(selectedDesignId, id))}
      disabled={disabled}
    >
      {(design) => (
        <QuickDesignCard name={design.name} preview={design.preview} />
      )}
    </ChoiceCards>
  );
}
