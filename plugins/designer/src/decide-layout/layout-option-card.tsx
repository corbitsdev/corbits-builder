import type { ReactNode } from "react";
import styles from "./layout-option-card.module.css";

export type LayoutOptionCardProps = {
  title: string;
  description: string;
  diagram: ReactNode;
  descriptionId?: string | undefined;
};

/** A layout option's card: a pre-drawn diagram over a title and description. */
export function LayoutOptionCard({
  title,
  description,
  diagram,
  descriptionId,
}: LayoutOptionCardProps) {
  return (
    <span className={styles.face} data-slot="layout-option-card">
      <span className={styles.stage}>
        <span className={styles.diagramFrame}>{diagram}</span>
      </span>
      <span className={styles.footer}>
        <span className={styles.title}>{title}</span>
        <span id={descriptionId} className={styles.description}>
          {description}
        </span>
      </span>
    </span>
  );
}
