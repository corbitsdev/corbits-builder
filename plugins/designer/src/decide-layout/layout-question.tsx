import type { ReactNode } from "react";
import { ChoiceCards, type Recommendation } from "../choice-cards.tsx";
import { LayoutOptionCard } from "./layout-option-card.tsx";

export type LayoutOption<Id extends string = string> = {
  readonly id: Id;
  readonly title: string;
  readonly description: string;
  readonly diagram: ReactNode;
};

export type LayoutQuestionWords = {
  /** Names the set of layouts for assistive tech. */
  readonly label: string;
  /** The badge on the recommended layout. */
  readonly recommended: string;
};

export type LayoutQuestionProps<Id extends string = string> = {
  words: LayoutQuestionWords;
  options: readonly LayoutOption<Id>[];
  selectedId: Id | null;
  recommended?: Recommendation<Id> | undefined;
  onSelect?: ((id: Id) => void) | undefined;
};

/**
 * Layout Question chooser: `LayoutOptionCard`s side by side with a `RecommendedBox` beneath the
 * recommended option (Hi-fi 105:281 Navigation & 105:485 Data presentation).
 */
export function LayoutQuestion<Id extends string = string>({
  words,
  options,
  selectedId,
  recommended,
  onSelect,
}: LayoutQuestionProps<Id>) {
  return (
    <ChoiceCards
      label={words.label}
      options={options.map((option) => ({ ...option, label: option.title }))}
      choice={selectedId}
      onChoose={onSelect}
      size="large"
      recommended={recommended && { ...recommended, label: words.recommended }}
    >
      {(option, descriptionId) => (
        <LayoutOptionCard
          title={option.title}
          description={option.description}
          diagram={option.diagram}
          descriptionId={descriptionId}
        />
      )}
    </ChoiceCards>
  );
}
