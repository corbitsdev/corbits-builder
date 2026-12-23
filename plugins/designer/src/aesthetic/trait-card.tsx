import type { ReactNode } from "react";
import { Button } from "@corbits/react-ui";
import { Undo2 } from "lucide-react";
import { CommentArea } from "@corbits-builder/plugin-ui/comment-layer";
import { text } from "../design-application/definition.ts";
import styles from "./trait-card.module.css";

export type TraitCardProps = {
  target: string;
  graphic: ReactNode;
  title: string;
  not?: string | undefined;
  source?: string;
  wide?: boolean;
  /** Gives a customized card back to its slider. */
  reset?: { disabled: boolean; onReset: () => void };
};

export function TraitCard({
  target,
  graphic,
  title,
  not,
  source,
  wide = false,
  reset,
}: TraitCardProps) {
  return (
    <div className={styles.card} data-wide={wide || undefined}>
      <CommentArea target={target} label={title}>
        <article
          className={styles.inner}
          data-slot="trait-card"
          data-card={target}
        >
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
      {reset !== undefined && (
        <div className={styles.corner}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={styles.reset}
            aria-label={text.undoFor(title)}
            title={text.undo}
            disabled={reset.disabled}
            onClick={reset.onReset}
          >
            <Undo2 aria-hidden />
            <span className={styles.undo}>{text.undo}</span>
          </Button>
        </div>
      )}
    </div>
  );
}
