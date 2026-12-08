import styles from "./type-card.module.css";

export type TypeSpecimen = {
  readonly title: string;
  readonly subtitle: string;
  readonly body: string;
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
  /** The sample text the pairing is set in. */
  specimen: TypeSpecimen;
  fontsId?: string | undefined;
};

/**
 * A font pairing's card (Hi-fi component 134:32): a specimen set in the pairing, with the
 * pairing's name and fonts underneath.
 */
export function TypeCard({
  name,
  fontsLabel,
  headingFont,
  bodyFont,
  headingWeight,
  headingLineHeight = 1.15,
  bodyLineHeight = 1.45,
  specimen,
  fontsId,
}: TypeCardProps) {
  return (
    <span className={styles.face} data-slot="type-card">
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
      <span id={fontsId} className={styles.fonts}>
        {fontsLabel}
      </span>
    </span>
  );
}
