/**
 * Standalone, composable colour palette card (Hi-fi component 134:31).
 */
import type { KeyboardEvent } from "react";
import styles from "./theme-card.module.css";

export type ThemeCardProps = {
  name: string;
  description: string;
  swatches: readonly [string, string, string, string];
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean | undefined;
  paletteId?: string | undefined;
  /** Pins a visual state in component stories without pointer simulation. */
  visualState?: "default" | "hover" | "selected" | undefined;
  tabIndex?: number | undefined;
  onKeyDown?: ((event: KeyboardEvent<HTMLButtonElement>) => void) | undefined;
  buttonRef?: ((element: HTMLButtonElement | null) => void) | undefined;
};

export function ThemeCard({
  name,
  description,
  swatches,
  selected,
  onSelect,
  disabled = false,
  paletteId,
  visualState,
  tabIndex,
  onKeyDown,
  buttonRef,
}: ThemeCardProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      role="radio"
      aria-checked={selected}
      className={styles.card}
      data-slot="theme-card"
      data-palette-id={paletteId}
      data-selected={selected ? "" : undefined}
      data-visual-state={visualState}
      disabled={disabled}
      tabIndex={tabIndex}
      onClick={onSelect}
      onKeyDown={onKeyDown}
    >
      <span className={styles.swatches} aria-hidden="true">
        {swatches.map((hex, index) => (
          <span
            key={index}
            className={styles.swatch}
            style={{ backgroundColor: hex }}
          />
        ))}
      </span>
      <span className={styles.name}>{name}</span>
      <span className={styles.description}>{description}</span>
    </button>
  );
}
