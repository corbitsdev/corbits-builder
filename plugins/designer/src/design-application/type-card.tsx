/**
 * Standalone, composable typography pairing card (Hi-fi component 134:32).
 */
import type { KeyboardEvent } from "react";
import styles from "./type-card.module.css";

export type TypeSpecimen = {
  readonly title: string;
  readonly subtitle: string;
  readonly body: string;
};

const DEFAULT_SPECIMEN: TypeSpecimen = {
  title: "Title",
  subtitle: "Subtitle",
  body: "Paragraph text that is easy to read.",
};

export type TypeCardProps = {
  name: string;
  fontsLabel: string;
  /** CSS font-family stack for the specimen heading. */
  headingFont: string;
  /** CSS font-family stack for the specimen subtitle and paragraph. */
  bodyFont: string;
  headingWeight: number;
  headingLineHeight?: number | undefined;
  bodyLineHeight?: number | undefined;
  specimen?: TypeSpecimen | undefined;
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean | undefined;
  pairingId?: string | undefined;
  /** Pins a visual state in component stories without pointer simulation. */
  visualState?: "default" | "hover" | "selected" | undefined;
  tabIndex?: number | undefined;
  onKeyDown?: ((event: KeyboardEvent<HTMLButtonElement>) => void) | undefined;
  buttonRef?: ((element: HTMLButtonElement | null) => void) | undefined;
};

export function TypeCard({
  name,
  fontsLabel,
  headingFont,
  bodyFont,
  headingWeight,
  headingLineHeight = 1.15,
  bodyLineHeight = 1.45,
  specimen = DEFAULT_SPECIMEN,
  selected,
  onSelect,
  disabled = false,
  pairingId,
  visualState,
  tabIndex,
  onKeyDown,
  buttonRef,
}: TypeCardProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      role="radio"
      aria-checked={selected}
      className={styles.card}
      data-slot="type-card"
      data-pairing-id={pairingId}
      data-selected={selected ? "" : undefined}
      data-visual-state={visualState}
      disabled={disabled}
      tabIndex={tabIndex}
      onClick={onSelect}
      onKeyDown={onKeyDown}
    >
      <span className={styles.specimen} aria-hidden="true">
        <span
          className={styles.specimenTitle}
          style={{
            fontFamily: headingFont,
            fontWeight: headingWeight,
            lineHeight: headingLineHeight,
          }}
        >
          {specimen.title}
        </span>
        <span
          className={styles.specimenSubtitle}
          style={{ fontFamily: bodyFont }}
        >
          {specimen.subtitle}
        </span>
        <span
          className={styles.specimenBody}
          style={{ fontFamily: bodyFont, lineHeight: bodyLineHeight }}
        >
          {specimen.body}
        </span>
      </span>
      <span className={styles.divider} aria-hidden="true" />
      <span className={styles.name}>{name}</span>
      <span className={styles.fonts}>{fontsLabel}</span>
    </button>
  );
}
