import type { ReactNode } from "react";
import {
  ChoiceCards,
  type Recommendation,
} from "../design-application/choice-cards.tsx";
import { LayoutExpand, LayoutOptionCard } from "./layout-option-card.tsx";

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
  /** Names the button that enlarges a layout's diagram. */
  readonly enlarge: (title: string) => string;
};

export type LayoutQuestionProps<Id extends string = string> = {
  words: LayoutQuestionWords;
  options: readonly LayoutOption<Id>[];
  selectedId: Id | null;
  recommended?: Recommendation<Id> | undefined;
  onSelect?: ((id: Id) => void) | undefined;
  onExpand?: ((id: Id) => void) | undefined;
  disabled?: boolean | undefined;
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
  onExpand,
  disabled = false,
}: LayoutQuestionProps<Id>) {
  return (
    <ChoiceCards
      label={words.label}
      options={options.map((option) => ({ ...option, label: option.title }))}
      choice={selectedId}
      onChoose={onSelect}
      disabled={disabled}
      size="large"
      recommended={recommended && { ...recommended, label: words.recommended }}
      beside={(option) =>
        onExpand !== undefined && (
          <LayoutExpand
            label={words.enlarge(option.title)}
            disabled={disabled}
            onExpand={() => onExpand(option.id)}
          />
        )
      }
    >
      {(option, descriptionId) => (
        <LayoutOptionCard
          title={option.title}
          description={option.description}
          diagram={option.diagram}
          expandable={onExpand !== undefined}
          descriptionId={descriptionId}
        />
      )}
    </ChoiceCards>
  );
}
