import {
  useEffect,
  useId,
  useRef,
  type CSSProperties,
  type ReactNode,
} from "react";
import { CommentLayer } from "@corbits-builder/plugin-ui/comment-layer";
import type { Comments } from "@corbits-builder/plugin-ui/comments";
import { text } from "../design-application/definition.ts";
import { InspirationGraphic, TraitGraphic } from "./graphic.tsx";
import {
  STOPS,
  type DesignOverrides,
  type Position,
  type SliderValues,
} from "./schema.ts";
import { TraitCard, type TraitCardProps } from "./trait-card.tsx";
import {
  commentsOnCards,
  inspirationKey,
  lookOf,
  scorecard,
} from "./traits.ts";
import styles from "./scorecard.module.css";

type Part = {
  id: string;
  heading: ReactNode;
  aside?: ReactNode;
  summary: string;
  cards: readonly TraitCardProps[];
  wideFirst: boolean;
  /** Where its slider is; an inspiration row has none. */
  position?: Position;
};

type Props = {
  sliders: SliderValues;
  value: DesignOverrides;
  onChange?: (value: DesignOverrides) => void;
  disabled?: boolean;
};

type SharedLook = CSSProperties & Record<`--${string}`, string>;

const GRAY_PANELS: SharedLook = {
  "--panel-hue": "var(--wb-foreground)",
  "--panel-end": "var(--wb-muted-foreground)",
};

// A wide card spans two of the four columns, so a lone card takes half the row.
function wideCards(count: number, wideFirst: boolean): boolean[] {
  if (count >= 4) return Array.from({ length: count }, () => false);
  if (count === 3) return [wideFirst, false, !wideFirst];
  return Array.from({ length: count }, () => true);
}

function Meter({ position }: { position: Position }) {
  return (
    <span className={styles.meter} aria-hidden="true">
      {STOPS.map((stop) => (
        <span
          key={stop}
          className={styles.dash}
          data-on={stop === position || undefined}
        />
      ))}
    </span>
  );
}

function scrollTo(anchor: string, block: ScrollLogicalPosition) {
  let behavior: ScrollBehavior = "smooth";
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    behavior = "auto";
  document.getElementById(anchor)?.scrollIntoView({ behavior, block });
}

function goTo(anchor: string) {
  scrollTo(anchor, "start");
  // Scrolling alone leaves focus on the chip, so the next Tab would start from the top again.
  document.getElementById(`${anchor}-title`)?.focus({ preventScroll: true });
}

/** Shows what a moved slider changed: brings its section into view and rings its cards. */
function useMovedSection(position: Position | undefined, anchor: string) {
  const shown = useRef(position);
  useEffect(() => {
    if (position === undefined || shown.current === position) return;
    shown.current = position;
    scrollTo(anchor, "nearest");
    const cards = document
      .getElementById(anchor)
      ?.querySelectorAll('[data-slot="trait-card"]');
    for (const card of cards ?? [])
      card.animate(
        [
          { boxShadow: "0 0 0 2px var(--wb-action)" },
          { boxShadow: "0 0 0 2px var(--wb-action)", offset: 0.6 },
          { boxShadow: "0 0 0 2px transparent" },
        ],
        { duration: 1600, easing: "ease-out" },
      );
  }, [position, anchor]);
}

function Section({
  anchor,
  heading,
  aside,
  summary,
  cards,
  wideFirst,
  position,
}: Part & { anchor: string }) {
  useMovedSection(position, anchor);
  const wide = wideCards(cards.length, wideFirst);
  return (
    <section
      id={anchor}
      className={styles.section}
      aria-labelledby={`${anchor}-title`}
    >
      <header className={styles.sectionHead}>
        <h3 id={`${anchor}-title`} className={styles.lead} tabIndex={-1}>
          {heading}
        </h3>
        {aside}
      </header>
      <p className={styles.summary}>{summary}</p>
      <div className={styles.cards}>
        {cards.map((card, index) => (
          <TraitCard key={card.target} {...card} wide={wide[index] ?? false} />
        ))}
      </div>
    </section>
  );
}

// The cards follow sliders and are never saved; only the comments go back through onChange.
export function Scorecard({
  sliders,
  value,
  onChange,
  disabled = false,
}: Props) {
  const sections = scorecard(sliders, value.cardOverrides);
  const { sample } = lookOf("vocabulary", sliders, value.cardOverrides);
  const { radius } = lookOf("corners", sliders, value.cardOverrides);
  const { tint } = lookOf("accent", sliders, value.cardOverrides);
  // Every picture keeps to the corners and the surface color that these two cards settle.
  const shared: SharedLook = {
    "--roundest": `${String(radius)}px`,
    ...(tint === 0 ? GRAY_PANELS : {}),
  };
  const parts: Part[] = sections.map((section, index) => ({
    id: section.id,
    heading: (
      <>
        {section.lead}{" "}
        <span className={styles.other}>
          {text.over} {section.other}
        </span>
      </>
    ),
    aside: (
      <span className={styles.strength}>
        {text.strength[section.strength]}
        <Meter position={section.position} />
      </span>
    ),
    summary: section.summary,
    cards: section.cards.map((card) => ({
      target: card.key,
      graphic: <TraitGraphic look={card.look} label={sample} />,
      title: card.title,
      not: card.not,
    })),
    // The design alternates the wide card down the page.
    wideFirst: index % 2 === 0,
    position: section.position,
  }));
  if (value.inspiration.length > 0)
    parts.push({
      id: "inspiration",
      heading: text.inspiration,
      summary: text.inspirationSummary,
      cards: value.inspiration.map((card) => ({
        target: inspirationKey(card),
        graphic: <InspirationGraphic card={card} />,
        source: text.sources[card.source],
        title: card.title,
        not: card.from,
      })),
      wideFirst: true,
    });

  // The layer hands back read-only lists; the saved value is plain arrays.
  const comment = (next: Comments) =>
    onChange?.({
      ...value,
      comments: { comments: [...next.comments], writing: next.writing },
    });

  return (
    <CommentLayer
      value={commentsOnCards(value)}
      onChange={comment}
      words={text}
      disabled={disabled}
    >
      <Sheet sections={sections} parts={parts} style={shared} />
    </CommentLayer>
  );
}

function Sheet({
  sections,
  parts,
  style,
}: {
  sections: ReturnType<typeof scorecard>;
  parts: readonly Part[];
  style: SharedLook;
}) {
  // Prefixed per scorecard, so two on one page do not share section ids.
  const base = useId();
  const anchor = (id: string) => `${base}scorecard-${id}`;
  return (
    <div
      className={styles.scorecard}
      style={style}
      data-slot="aesthetic-scorecard"
    >
      <nav className={styles.chips} aria-label={text.sliders}>
        {sections.map((section) => (
          <button
            key={section.id}
            type="button"
            className={styles.chip}
            aria-label={text.goTo(section.lead)}
            onClick={() => goTo(anchor(section.id))}
          >
            {section.lead}
            <Meter position={section.position} />
          </button>
        ))}
      </nav>
      {parts.map((part) => (
        <Section key={part.id} anchor={anchor(part.id)} {...part} />
      ))}
    </div>
  );
}
