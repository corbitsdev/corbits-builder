/**
 * Standalone, composable quick design card (Hi-fi component 134:30).
 * Accepts any preview node so callers can compose it with token thumbnails or live sample frames.
 */
import type { KeyboardEvent, ReactNode } from "react";
import styles from "./quick-design-card.module.css";

export type QuickDesignCardProps = {
  name: string;
  preview: ReactNode;
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean | undefined;
  /** Optional identifier exposed on data-design-id for testing. */
  designId?: string | undefined;
  /** Pins a visual state in component stories without pointer simulation. */
  visualState?: "default" | "hover" | "selected" | undefined;
  tabIndex?: number | undefined;
  onKeyDown?: ((event: KeyboardEvent<HTMLButtonElement>) => void) | undefined;
  buttonRef?: ((element: HTMLButtonElement | null) => void) | undefined;
};

export function QuickDesignCard({
  name,
  preview,
  selected,
  onSelect,
  disabled = false,
  designId,
  visualState,
  tabIndex,
  onKeyDown,
  buttonRef,
}: QuickDesignCardProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      role="radio"
      aria-checked={selected}
      className={styles.card}
      data-slot="quick-design-card"
      data-design-id={designId}
      data-selected={selected ? "" : undefined}
      data-visual-state={visualState}
      disabled={disabled}
      tabIndex={tabIndex}
      onClick={onSelect}
      onKeyDown={onKeyDown}
    >
      <div className={styles.preview}>{preview}</div>
      <span className={styles.name}>{name}</span>
    </button>
  );
}
