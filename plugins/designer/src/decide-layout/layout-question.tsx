import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@corbits/react-ui";
import { ArrowLeft, Maximize2 } from "lucide-react";
import {
  CommentArea,
  CommentLayer,
  type CommentWords,
} from "@corbits-builder/plugin-ui/comment-layer";
import type { Comments } from "@corbits-builder/plugin-ui/comments";
import { ChoiceCards, type Recommendation } from "../choice-cards.tsx";
import badgeStyles from "../recommended-box.module.css";
import { LayoutOptionCard } from "./layout-option-card.tsx";
import styles from "./layout-option-card.module.css";

export type LayoutOption<Id extends string = string> = {
  readonly id: Id;
  readonly title: string;
  readonly description: string;
  readonly diagram: ReactNode;
};

type LayoutQuestionWords = CommentWords & {
  readonly label: string;
  readonly recommended: string;
  readonly enlarge: (title: string) => string;
  /** Leaves the enlarged option for both options again; the room's close stays the only X. */
  readonly back: string;
};

type LayoutQuestionProps<Id extends string = string> = {
  words: LayoutQuestionWords;
  options: readonly LayoutOption<Id>[];
  selectedId: Id | null;
  recommended?: Recommendation<Id> | undefined;
  onSelect?: ((id: Id) => void) | undefined;
  /** The comments on the enlarged diagrams; the parent keeps them, as the layer asks. */
  comments: Comments;
  onComment: (comments: Comments) => void;
};

type EnlargedOptionProps = {
  option: LayoutOption;
  words: LayoutQuestionWords;
  recommended: Recommendation | undefined;
  comments: Comments;
  onComment: (comments: Comments) => void;
  onClose: () => void;
};

/** Follows Hi-fi 105:281 (navigation), 105:485 (data presentation) and 138:2 (enlarged diagram). */
export function LayoutQuestion<Id extends string = string>({
  words,
  options,
  selectedId,
  recommended,
  onSelect,
  comments,
  onComment,
}: LayoutQuestionProps<Id>) {
  const [enlargedId, setEnlargedId] = useState<Id | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (enlargedId === null) opener.current?.focus();
  }, [enlargedId]);
  const enlarged = options.find((option) => option.id === enlargedId);
  return (
    <>
      {/* Hidden rather than gone, so closing the enlarged option gives focus back to its button. */}
      <div hidden={enlarged !== undefined}>
        <ChoiceCards
          label={words.label}
          options={options.map((option) => ({
            ...option,
            label: option.title,
          }))}
          choice={selectedId}
          onChoose={onSelect}
          size="large"
          recommended={
            recommended && { ...recommended, label: words.recommended }
          }
          beside={(option) => (
            <Button
              type="button"
              size="icon"
              variant="outline"
              className={styles.enlarge}
              aria-label={words.enlarge(option.title)}
              onClick={(event) => {
                opener.current = event.currentTarget;
                setEnlargedId(option.id);
              }}
            >
              <Maximize2 aria-hidden="true" />
            </Button>
          )}
        >
          {(option, descriptionId) => (
            <LayoutOptionCard
              title={option.title}
              description={option.description}
              diagram={option.diagram}
              descriptionId={descriptionId}
            />
          )}
        </ChoiceCards>
      </div>
      {enlarged !== undefined && (
        <EnlargedOption
          option={enlarged}
          words={words}
          recommended={recommended}
          comments={comments}
          onComment={onComment}
          onClose={() => setEnlargedId(null)}
        />
      )}
    </>
  );
}

/** Hi-fi 138:2 draws no way to pick here, so the pick made before stays as it was. */
function EnlargedOption({
  option,
  words,
  recommended,
  comments,
  onComment,
  onClose,
}: EnlargedOptionProps) {
  const isRecommended = option.id === recommended?.id;
  return (
    <section
      className={styles.enlarged}
      data-slot="layout-enlarged"
      aria-label={option.title}
      tabIndex={-1}
      onKeyDown={(event) => {
        // A comment box marks its own Escape as used, and closes only itself.
        if (event.key !== "Escape" || event.defaultPrevented) return;
        // Marked as used, so the room behind the screen stays open.
        event.preventDefault();
        onClose();
      }}
    >
      <Button
        type="button"
        size="icon"
        variant="outline"
        className={styles.back}
        aria-label={words.back}
        title={words.back}
        autoFocus
        onClick={onClose}
      >
        <ArrowLeft size={18} aria-hidden="true" />
      </Button>
      <CommentLayer value={comments} onChange={onComment} words={words}>
        <div className={styles.panel}>
          {/* Outside the zoom, so the comment box keeps its own size. */}
          <CommentArea target={option.id} label={option.title}>
            <div className={styles.zoomed}>{option.diagram}</div>
          </CommentArea>
        </div>
      </CommentLayer>
      <h3 className={styles.title}>
        {option.title}
        {isRecommended && (
          <span className={badgeStyles.badge}>{words.recommended}</span>
        )}
      </h3>
      <p className={styles.description}>{option.description}</p>
      {isRecommended && recommended.reason !== undefined && (
        <p className={styles.reason}>{recommended.reason}</p>
      )}
    </section>
  );
}
