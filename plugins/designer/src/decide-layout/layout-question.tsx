import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@corbits/react-ui";
import { Maximize2 } from "lucide-react";
import { PageBack, PageTop } from "@corbits-builder/plugin-ui/page";
import { ScreenTag } from "@corbits-builder/plugin-ui/screen-card";
import { ChoiceCards, type Recommendation } from "../choice-cards.tsx";
import { LayoutOptionCard } from "./layout-option-card.tsx";
import styles from "./layout-option-card.module.css";

export type LayoutOption<Id extends string = string> = {
  readonly id: Id;
  readonly title: string;
  readonly description: string;
  readonly diagram: ReactNode;
};

type LayoutQuestionWords = {
  readonly label: string;
  readonly recommended: string;
  readonly enlarge: (title: string) => string;
  /** Leaves the enlarged option for both options again; the room's close stays the only X. */
  readonly back: string;
};

type LayoutQuestionProps<Id extends string = string> = {
  /** What stands above the options while none is enlarged, such as the step's heading. */
  above?: ReactNode;
  words: LayoutQuestionWords;
  options: readonly LayoutOption<Id>[];
  selectedId: Id | null;
  recommended?: Recommendation<Id> | undefined;
  onSelect?: ((id: Id) => void) | undefined;
  /** Offers to open an option's diagram large; a plain one reads whole at the card's size. */
  enlargeable?: boolean;
};

type EnlargedOptionProps = {
  option: LayoutOption;
  words: LayoutQuestionWords;
  recommended: Recommendation | undefined;
  onClose: () => void;
};

/** Follows Hi-fi 105:281 (navigation), 105:485 (data presentation) and 138:2 (enlarged diagram). */
export function LayoutQuestion<Id extends string = string>({
  above,
  words,
  options,
  selectedId,
  recommended,
  onSelect,
  enlargeable = true,
}: LayoutQuestionProps<Id>) {
  const [enlargedId, setEnlargedId] = useState<Id | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (enlargedId === null) opener.current?.focus();
  }, [enlargedId]);
  const enlarged = options.find((option) => option.id === enlargedId);
  return (
    <>
      {enlarged === undefined ? above : null}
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
          beside={
            enlargeable
              ? (option) => (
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
                )
              : undefined
          }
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
          onClose={() => setEnlargedId(null)}
        />
      )}
    </>
  );
}

/**
 * Hi-fi 138:2 draws no way to pick here, so the pick made before stays as it was. The way back is
 * the page's own, in its top row across from the room's close.
 */
function EnlargedOption({
  option,
  words,
  recommended,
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
        if (event.key !== "Escape") return;
        // Marked as used, so the room behind the screen stays open.
        event.preventDefault();
        onClose();
      }}
    >
      <PageTop
        start={<PageBack label={words.back} onClick={onClose} autoFocus />}
      />
      <div className={styles.panel}>
        <div className={styles.zoomed}>{option.diagram}</div>
      </div>
      <h3 className={styles.title}>
        {option.title}
        {isRecommended && <ScreenTag>{words.recommended}</ScreenTag>}
      </h3>
      <p className={styles.description}>{option.description}</p>
      {isRecommended && recommended.reason !== undefined && (
        <p className={styles.reason}>{recommended.reason}</p>
      )}
    </section>
  );
}
