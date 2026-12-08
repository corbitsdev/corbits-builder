/**
 * One scorecard card: its picture, title and "Not" line. Any spot on it takes a comment.
 */
import type { ReactNode } from "react";
import { CommentArea } from "@corbits-builder/plugin-ui/comment-layer";
import { text } from "./text.ts";
import styles from "./trait-card.module.css";

export type TraitCardProps = {
  /** What a comment on the card is on: its key. */
  target: string;
  graphic: ReactNode;
  title: string;
  not: string;
  /** Where an Also card came from, such as "You said". */
  source?: string;
  /** Changed since the last round. */
  updated?: boolean;
  wide?: boolean;
};

export function TraitCard({
  target,
  graphic,
  title,
  not,
  source,
  updated = false,
  wide = false,
}: TraitCardProps) {
  return (
    <div className={[styles.card, wide ? styles.wide : ""].join(" ")}>
      <CommentArea target={target} label={title}>
        <article className={styles.inner} data-slot="trait-card">
          {graphic}
          <div className={styles.words}>
            {source !== undefined && (
              <span className={styles.source}>{source}</span>
            )}
            <h4 className={styles.title}>
              {title}
              {updated && (
                <span className={styles.updated}>{text.updated}</span>
              )}
            </h4>
            <p className={styles.not}>{not}</p>
          </div>
        </article>
      </CommentArea>
    </div>
  );
}
