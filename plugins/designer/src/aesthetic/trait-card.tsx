import type { ReactNode } from "react";
import { CommentArea } from "@corbits-builder/plugin-ui/comment-layer";
import styles from "./trait-card.module.css";

export type TraitCardProps = {
  /** What a comment on the card is on: its key. */
  target: string;
  graphic: ReactNode;
  title: string;
  not: string;
  /** Where an inspiration card came from, such as "You said". */
  source?: string;
  wide?: boolean;
};

/** One scorecard card: its picture, title and "Not" line. Any spot on it takes a comment. */
export function TraitCard({
  target,
  graphic,
  title,
  not,
  source,
  wide = false,
}: TraitCardProps) {
  return (
    <div className={styles.card} data-wide={wide || undefined}>
      <CommentArea target={target} label={title}>
        <article className={styles.inner} data-slot="trait-card">
          {graphic}
          <div className={styles.words}>
            {source !== undefined && (
              <span className={styles.source}>{source}</span>
            )}
            <h4 className={styles.title}>{title}</h4>
            <p className={styles.not}>{not}</p>
          </div>
        </article>
      </CommentArea>
    </div>
  );
}
