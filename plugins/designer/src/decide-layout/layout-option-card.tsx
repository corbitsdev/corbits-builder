/**
 * Standalone, composable layout option card showing a pre-drawn diagram, title, description,
 * and an optional expand action (rendered as a sibling button to avoid nested interactive controls).
 */
import type { KeyboardEvent, ReactNode } from "react";
import { Maximize2 } from "lucide-react";
import styles from "./layout-option-card.module.css";

export type LayoutOptionCardProps = {
  title: string;
  description: string;
  diagram: ReactNode;
  selected: boolean;
  onSelect: () => void;
  onExpand?: (() => void) | undefined;
  expandLabel?: string | undefined;
  disabled?: boolean | undefined;
  optionId?: string | undefined;
  /** Pins a visual state in component stories without pointer simulation. */
  visualState?: "default" | "hover" | "selected" | undefined;
  tabIndex?: number | undefined;
  onKeyDown?: ((event: KeyboardEvent<HTMLButtonElement>) => void) | undefined;
  buttonRef?: ((element: HTMLButtonElement | null) => void) | undefined;
};

export function LayoutOptionCard({
  title,
  description,
  diagram,
  selected,
  onSelect,
  onExpand,
  expandLabel,
  disabled = false,
  optionId,
  visualState,
  tabIndex,
  onKeyDown,
  buttonRef,
}: LayoutOptionCardProps) {
  return (
    <div
      className={styles.wrapper}
      data-slot="layout-option-card-wrapper"
      data-expandable={onExpand === undefined ? undefined : ""}
    >
      <button
        ref={buttonRef}
        type="button"
        role="radio"
        aria-checked={selected}
        className={styles.card}
        data-slot="layout-option-card"
        data-option-id={optionId}
        data-selected={selected ? "" : undefined}
        data-visual-state={visualState}
        disabled={disabled}
        tabIndex={tabIndex}
        onClick={onSelect}
        onKeyDown={onKeyDown}
      >
        <span className={styles.stage}>
          <span className={styles.diagramFrame}>{diagram}</span>
        </span>
        <span className={styles.footer}>
          <span className={styles.title}>{title}</span>
          <span className={styles.description}>{description}</span>
        </span>
      </button>
      {onExpand === undefined ? null : (
        <button
          type="button"
          className={styles.expand}
          aria-label={expandLabel ?? `Enlarge ${title}`}
          disabled={disabled}
          onClick={onExpand}
        >
          <Maximize2 size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
