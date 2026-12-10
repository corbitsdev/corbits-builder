import type { ReactNode } from "react";
import styles from "./quick-design-card.module.css";

export type QuickDesignCardProps = {
  name: string;
  preview: ReactNode;
};

/**
 * A quick design's card (Hi-fi component 134:30): a preview of the design over its name. The
 * preview is any node, so a caller can pass a token thumbnail or a live sample frame.
 */
export function QuickDesignCard({ name, preview }: QuickDesignCardProps) {
  return (
    <span className={styles.face} data-slot="quick-design-card">
      {/* A live sample has links and buttons, and Tab would stop on each one inside the card. */}
      <span className={styles.preview} inert>
        {preview}
      </span>
      <span className={styles.name}>{name}</span>
    </span>
  );
}
