import type { ReactNode } from "react";
import { CommentArea } from "@corbits-builder/plugin-ui/comment-layer";
import styles from "./trait-card.module.css";

export type TraitCardProps = {
  target: string;
  graphic: ReactNode;
  title: string;
  not?: string | undefined;
  source?: string;
  wide?: boolean;
};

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
            {not !== undefined && not.length > 0 && (
              <p className={styles.not}>{not}</p>
            )}
          </div>
        </article>
      </CommentArea>
    </div>
  );
}
