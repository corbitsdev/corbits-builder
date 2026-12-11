import styles from "./theme-card.module.css";

export type ThemeCardProps = {
  name: string;
  description: string;
  swatches: readonly [string, string, string, string];
  descriptionId?: string | undefined;
};

/**
 * A colour palette's card (Hi-fi component 134:31): four swatches, the palette's name and a line
 * on its character.
 */
export function ThemeCard({
  name,
  description,
  swatches,
  descriptionId,
}: ThemeCardProps) {
  return (
    <span className={styles.face} data-slot="theme-card">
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
      <span id={descriptionId} className={styles.description}>
        {description}
      </span>
    </span>
  );
}
