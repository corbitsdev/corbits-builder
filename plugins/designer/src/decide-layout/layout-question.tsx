/**
 * Layout Question chooser: composes two `LayoutOptionCard`s side by side with a `RecommendedBox`
 * beneath the recommended option (Hi-fi 105:281 Navigation & 105:485 Data presentation).
 */
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { RecommendedBox } from "../design-application/recommended-box.tsx";
import { LayoutOptionCard } from "./layout-option-card.tsx";
import styles from "./layout-question.module.css";

export type LayoutOption<Id extends string = string> = {
  readonly id: Id;
  readonly title: string;
  readonly description: string;
  readonly diagram: ReactNode;
};

export type LayoutQuestionProps<Id extends string = string> = {
  label?: string | undefined;
  options: readonly LayoutOption<Id>[];
  selectedId: Id | null;
  recommendedId?: Id | undefined;
  recommendedLabel?: string | undefined;
  recommendedReason?: string | undefined;
  onSelect: (id: Id) => void;
  onExpand?: ((id: Id) => void) | undefined;
  disabled?: boolean | undefined;
};

const ARROW_STEPS: Readonly<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

export function LayoutQuestion<Id extends string = string>({
  label = "Layout options",
  options,
  selectedId,
  recommendedId,
  recommendedLabel,
  recommendedReason,
  onSelect,
  onExpand,
  disabled = false,
}: LayoutQuestionProps<Id>) {
  const cardRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const step = ARROW_STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = (index + step + options.length) % options.length;
    const target = options[next];
    if (target === undefined) return;
    onSelect(target.id);
    cardRefs.current[next]?.focus();
  };

  const selectedIndex =
    selectedId === null
      ? -1
      : options.findIndex((option) => option.id === selectedId);
  const tabStop = Math.max(0, selectedIndex);

  return (
    <div
      className={styles.grid}
      role="radiogroup"
      aria-label={label}
      data-slot="layout-question"
    >
      {options.map((option, index) => {
        const isRecommended =
          option.id === recommendedId && recommendedReason !== undefined;
        return (
          <div key={option.id} className={styles.column}>
            <LayoutOptionCard
              optionId={option.id}
              title={option.title}
              description={option.description}
              diagram={option.diagram}
              selected={option.id === selectedId}
              disabled={disabled}
              tabIndex={index === tabStop ? 0 : -1}
              onSelect={() => {
                if (!disabled) onSelect(option.id);
              }}
              onExpand={
                onExpand === undefined ? undefined : () => onExpand(option.id)
              }
              onKeyDown={(event) => handleKeyDown(event, index)}
              buttonRef={(element) => {
                cardRefs.current[index] = element;
              }}
            />
            {isRecommended ? (
              <RecommendedBox
                label={recommendedLabel}
                reason={recommendedReason}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
