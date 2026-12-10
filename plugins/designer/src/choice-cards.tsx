import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Button } from "@corbits/react-ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  RadioGroup,
  type Choice,
} from "@corbits-builder/plugin-ui/choice-segments";
import { RecommendedBox } from "./recommended-box.tsx";
import styles from "./choice-cards.module.css";

type CardChoice = Choice & {
  readonly description?: string | undefined;
};

export type Recommendation<Id extends string = string> = {
  readonly id: Id;
  readonly reason?: string | undefined;
};

export type RowWords = {
  /** Names the button that scrolls back to earlier cards. */
  readonly previous: string;
  /** Names the button that scrolls on to later cards. */
  readonly next: string;
};

export type ChoiceCardsProps<Option extends CardChoice> = {
  label: string;
  options: readonly Option[];
  choice: Option["id"] | null;
  onChoose?: ((id: Option["id"]) => void) | undefined;
  disabled?: boolean | undefined;
  /** Small fits swatches and specimens. Large fits layout diagrams. */
  size?: "small" | "medium" | "large" | undefined;
  preview?: ReactNode;
  /** Lays the cards in one row that scrolls sideways, so the preview above keeps its room. */
  row?: RowWords | undefined;
  recommended?:
    | (Recommendation<Option["id"]> & { readonly label: string })
    | undefined;
  /** Sits over the card, such as a button that enlarges it. */
  beside?: ((option: Option) => ReactNode) | undefined;
  /** The card's radio reads its description from the element with the given id. */
  children: (option: Option, descriptionId: string) => ReactNode;
};

const LOOK = {
  slot: "choice-cards-grid",
  group: styles.cards,
  option: styles.card,
  item: styles.item,
};

function joinIds(ids: readonly (string | false)[]): string | undefined {
  const present = ids.filter((id) => id !== false);
  if (present.length === 0) return undefined;
  return present.join(" ");
}

/** Every design step offers its options here, so all steps read and move alike. */
export function ChoiceCards<Option extends CardChoice>({
  label,
  options,
  choice,
  onChoose,
  disabled = false,
  size = "medium",
  preview,
  row,
  recommended,
  beside,
  children,
}: ChoiceCardsProps<Option>) {
  const base = useId();
  const recommendationId = `${base}-recommended`;
  const descriptionId = (option: Option) => `${base}-${option.id}-description`;
  const group = (
    <RadioGroup
      label={label}
      options={options}
      choice={choice}
      onChoose={(id) => onChoose?.(id)}
      disabled={disabled}
      grid
      look={LOOK}
      description={(option) =>
        joinIds([
          option.description !== undefined && descriptionId(option),
          option.id === recommended?.id && recommendationId,
        ])
      }
      beside={(option) => (
        <>
          {beside?.(option)}
          {option.id === recommended?.id && (
            <RecommendedBox
              id={recommendationId}
              label={recommended.label}
              reason={recommended.reason}
            />
          )}
        </>
      )}
    >
      {(option) => children(option, descriptionId(option))}
    </RadioGroup>
  );
  return (
    <div
      className={styles.root}
      data-slot="choice-cards"
      data-size={size}
      data-row={row ? "" : undefined}
    >
      {preview}
      {row ? <ScrollRow words={row}>{group}</ScrollRow> : group}
    </div>
  );
}

type RowStyle = CSSProperties & { "--arrow-middle": string };

type Ends = { readonly atStart: boolean; readonly atEnd: boolean };

function endsOf(track: HTMLElement): Ends {
  // A pixel of slack, because a zoomed page can stop a fraction short of either end.
  return {
    atStart: track.scrollLeft <= 1,
    atEnd: track.scrollLeft + track.clientWidth >= track.scrollWidth - 1,
  };
}

/** Each arrow shows only while there are cards out of sight on its side. */
function ScrollRow({
  words,
  children,
}: {
  words: RowWords;
  children: ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [ends, setEnds] = useState<Ends>({ atStart: true, atEnd: true });
  const [middle, setMiddle] = useState<number>();
  useEffect(() => {
    const element = track.current;
    if (element === null) return;
    // A chosen card past the first few would start out of sight.
    const chosen = element.querySelector('[aria-checked="true"]');
    if (chosen !== null) {
      const box = element.getBoundingClientRect();
      const card = chosen.getBoundingClientRect();
      if (card.right > box.right) element.scrollLeft += card.left - box.left;
    }
    const measure = () => {
      setEnds(endsOf(element));
      // On the cards, not the row, which also holds the notes under some of them.
      const card = element.querySelector('[role="radio"]');
      if (card === null) return;
      const top = element.getBoundingClientRect().top;
      const { top: cardTop, height } = card.getBoundingClientRect();
      setMiddle(cardTop - top + height / 2);
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    element.addEventListener("scroll", measure, { passive: true });
    return () => {
      resize.disconnect();
      element.removeEventListener("scroll", measure);
    };
  }, []);
  let rowStyle: RowStyle | undefined;
  if (middle !== undefined) rowStyle = { "--arrow-middle": `${middle}px` };
  const page = (direction: 1 | -1) => {
    const element = track.current;
    if (element === null) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollBy({
      left: direction * element.clientWidth,
      behavior: still ? "auto" : "smooth",
    });
  };
  return (
    <div className={styles.row} style={rowStyle}>
      <div ref={track} className={styles.track}>
        {children}
      </div>
      {!ends.atStart && (
        <Button
          type="button"
          size="icon"
          variant="outline"
          className={styles.arrow}
          data-side="start"
          aria-label={words.previous}
          onClick={() => page(-1)}
        >
          <ChevronLeft aria-hidden />
        </Button>
      )}
      {!ends.atEnd && (
        <Button
          type="button"
          size="icon"
          variant="outline"
          className={styles.arrow}
          data-side="end"
          aria-label={words.next}
          onClick={() => page(1)}
        >
          <ChevronRight aria-hidden />
        </Button>
      )}
    </div>
  );
}
