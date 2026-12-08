/**
 * Reusable recommendation callout (Hi-fi component 134:22): a solid action-blue "Recommended" pill
 * and short explanation placed underneath the recommended palette, typography, or layout option.
 */
import styles from "./recommended-box.module.css";

export type RecommendedBoxProps = {
  reason: string;
  label?: string | undefined;
};

export function RecommendedBox({
  reason,
  label = "Recommended",
}: RecommendedBoxProps) {
  return (
    <div className={styles.box} data-slot="recommended-box">
      <span className={styles.badge} data-slot="recommended-badge">
        {label}
      </span>
      <p className={styles.reason}>{reason}</p>
    </div>
  );
}
