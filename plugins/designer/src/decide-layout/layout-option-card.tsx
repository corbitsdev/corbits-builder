import type { ReactNode } from "react";
import { Maximize2 } from "lucide-react";
import styles from "./layout-option-card.module.css";

export type LayoutOptionCardProps = {
  title: string;
  description: string;
  diagram: ReactNode;
  /** Makes room above the diagram for the enlarge button, so the button covers none of it. */
  expandable?: boolean | undefined;
  descriptionId?: string | undefined;
};

export type LayoutExpandProps = {
  label: string;
  disabled?: boolean | undefined;
  onExpand?: (() => void) | undefined;
};

/**
 * A layout option's card: a pre-drawn diagram over a title and description. The enlarge button is
 * a separate control laid over the card, since a button can't hold another button.
 */
export function LayoutOptionCard({
  title,
  description,
  diagram,
  expandable = false,
  descriptionId,
}: LayoutOptionCardProps) {
  return (
    <span
      className={styles.face}
      data-slot="layout-option-card"
      data-expandable={expandable ? "" : undefined}
    >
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

/** Enlarges a layout option's diagram, from the room its card keeps above the diagram. */
export function LayoutExpand({
  label,
  disabled = false,
  onExpand,
}: LayoutExpandProps) {
  return (
    <button
      type="button"
      className={styles.expand}
      data-slot="layout-expand"
      aria-label={label}
      disabled={disabled}
      onClick={onExpand}
    >
      <Maximize2 size={14} aria-hidden="true" />
    </button>
  );
}
