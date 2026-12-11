import styles from "./recommended-box.module.css";

type RecommendedBoxProps = {
  /** Lets the recommended option's radio read the box as part of its description. */
  id?: string | undefined;
  label: string;
  reason?: string | undefined;
};

export function RecommendedBox({ id, label, reason }: RecommendedBoxProps) {
  return (
    <div id={id} className={styles.box} data-slot="recommended-box">
      <span className={styles.badge} data-slot="recommended-badge">
        {label}
      </span>
      {reason !== undefined && <p className={styles.reason}>{reason}</p>}
    </div>
  );
}
