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

function focusFallback(track: HTMLElement): void {
  const card = track.querySelector<HTMLElement>(
    '[role="radio"][tabindex="0"], [aria-checked="true"], [role="radio"]',
  );
  if (card !== null) {
    card.focus({ preventScroll: true });
    return;
  }
  track.focus({ preventScroll: true });
}

function shiftArrowFocus(
  nextEnds: Ends,
  element: HTMLElement,
  previous: HTMLButtonElement | null,
  next: HTMLButtonElement | null,
): "start" | "end" | null {
  if (nextEnds.atStart && document.activeElement === previous) {
    if (!nextEnds.atEnd && next !== null) {
      if (next.disabled) return "end";
      next.focus({ preventScroll: true });
      return null;
    }
    focusFallback(element);
    return null;
  }
  if (nextEnds.atEnd && document.activeElement === next) {
    if (!nextEnds.atStart && previous !== null) {
      if (previous.disabled) return "start";
      previous.focus({ preventScroll: true });
      return null;
    }
    focusFallback(element);
  }
  return null;
}

function revealChosen(element: HTMLElement) {
  const chosen = element.querySelector('[aria-checked="true"]');
  if (chosen === null) return;
  const box = element.getBoundingClientRect();
  const card = chosen.getBoundingClientRect();
  if (card.right > box.right) element.scrollLeft += card.left - box.left;
}

function scrollTrack(element: HTMLElement | null, direction: 1 | -1) {
  if (element === null) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element.scrollBy({
    left: direction * element.clientWidth,
    behavior: still ? "auto" : "smooth",
  });
}

function RowArrow({
  buttonRef,
  side,
  label,
  disabled,
  onClick,
}: {
  buttonRef: React.RefObject<HTMLButtonElement | null>;
  side: "start" | "end";
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      ref={buttonRef}
      type="button"
      size="icon"
      variant="outline"
      className={styles.arrow}
      data-side={side}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      {side === "start" ? (
        <ChevronLeft aria-hidden />
      ) : (
        <ChevronRight aria-hidden />
      )}
    </Button>
  );
}

function restoreArrowFocus(
  target: "start" | "end",
  ends: Ends,
  previous: HTMLButtonElement | null,
  next: HTMLButtonElement | null,
  track: HTMLElement | null,
) {
  if (target === "start" && !ends.atStart && previous !== null) {
    previous.focus({ preventScroll: true });
    return;
  }
  if (target === "end" && !ends.atEnd && next !== null) {
    next.focus({ preventScroll: true });
    return;
  }
  if (track !== null) focusFallback(track);
}

/** Each arrow shows only while there are cards out of sight on its side. */
function ScrollRow({
  words,
  children,
}: {
  words: RowWords;
  children: ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const previousButton = useRef<HTMLButtonElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<"start" | "end" | null>(null);
  const [ends, setEnds] = useState<Ends>({ atStart: true, atEnd: true });
  const [middle, setMiddle] = useState<number>();
  useEffect(() => {
    const element = track.current;
    const rowElement = container.current;
    if (element === null || rowElement === null) return;
    // A chosen card past the first few would start out of sight.
    revealChosen(element);
    const measure = () => {
      const nextEnds = endsOf(element);
      // Move focus before disabling the active arrow so keyboard focus never drops to document.body.
      const pending = shiftArrowFocus(
        nextEnds,
        element,
        previousButton.current,
        nextButton.current,
      );
      if (pending !== null) pendingFocus.current = pending;
      setEnds(nextEnds);
      // Measured from .row (the arrows' containing block) rather than .track, which bleeds above it.
      const card = element.querySelector('[role="radio"]');
      if (card === null) return;
      const top = rowElement.getBoundingClientRect().top;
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
  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    restoreArrowFocus(
      target,
      ends,
      previousButton.current,
      nextButton.current,
      track.current,
    );
  }, [ends]);
  const rowStyle: RowStyle | undefined =
    middle === undefined ? undefined : { "--arrow-middle": `${middle}px` };
  return (
    <div ref={container} className={styles.row} style={rowStyle}>
      <div ref={track} tabIndex={-1} className={styles.track}>
        {children}
      </div>
      <RowArrow
        buttonRef={previousButton}
        side="start"
        label={words.previous}
        disabled={ends.atStart}
        onClick={() => scrollTrack(track.current, -1)}
      />
      <RowArrow
        buttonRef={nextButton}
        side="end"
        label={words.next}
        disabled={ends.atEnd}
        onClick={() => scrollTrack(track.current, 1)}
      />
    </div>
  );
}
