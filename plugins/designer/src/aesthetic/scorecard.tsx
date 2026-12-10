import { useId, type ReactNode } from "react";
import { CommentLayer } from "@corbits-builder/plugin-ui/comment-layer";
import type { Comments } from "@corbits-builder/plugin-ui/comments";
import { InspirationGraphic, TraitGraphic } from "./graphic.tsx";
import {
  STOPS,
  type DesignOverrides,
  type Position,
  type SliderValues,
} from "./schema.ts";
import { text } from "./text.ts";
import { TraitCard, type TraitCardProps } from "./trait-card.tsx";
import { commentsOnCards, inspirationKey, scorecard } from "./traits.ts";
import styles from "./scorecard.module.css";

type Part = {
  id: string;
  heading: ReactNode;
  /** Beside the heading, such as how strongly a side leads. */
  aside?: ReactNode;
  summary: string;
  cards: readonly TraitCardProps[];
  /** With three cards, whether the first or the last spans two columns. */
  wideFirst: boolean;
};

type Props = {
  /** Where the person left the sliders, which every card on the scorecard follows. */
  sliders: SliderValues;
  /** The inspiration row and the comments on the cards, as `design.overrides` keeps them. */
  value: DesignOverrides;
  onChange?: (value: DesignOverrides) => void;
  disabled?: boolean;
};

/**
 * Which cards span two of the four columns. Three cards fill the row with one wide card; one or
 * two are all wide, so a lone card takes half the row.
 */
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

function goTo(anchor: string) {
  let behavior: ScrollBehavior = "smooth";
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    behavior = "auto";
  document.getElementById(anchor)?.scrollIntoView({ behavior, block: "start" });
  // Scrolling alone leaves focus on the chip, so the next Tab would start from the top again.
  document.getElementById(`${anchor}-title`)?.focus({ preventScroll: true });
}

function Section({
  anchor,
  heading,
  aside,
  summary,
  cards,
  wideFirst,
}: Part & { anchor: string }) {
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
          <TraitCard key={card.target} {...card} wide={wide[index]!} />
        ))}
      </div>
    </section>
  );
}

/**
 * The aesthetic scorecard step: what the four sliders mean for the design, a section of three
 * cards per slider, and the inspiration row of what Builder took from the person's own words. Any spot
 * on any card takes a comment. The cards follow `sliders` and are never kept; the step keeps
 * nothing of its own either, and hands every change to its comments back through `onChange`.
 */
export function Scorecard({
  sliders,
  value,
  onChange,
  disabled = false,
}: Props) {
  const sections = scorecard(sliders);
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
      graphic: <TraitGraphic look={card.look} />,
      title: card.title,
      not: card.not,
    })),
    // Alternating the wide card down the page, as the design draws it.
    wideFirst: index % 2 === 0,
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
      <Sheet sections={sections} parts={parts} />
    </CommentLayer>
  );
}

function Sheet({
  sections,
  parts,
}: {
  sections: ReturnType<typeof scorecard>;
  parts: readonly Part[];
}) {
  // Prefixed per scorecard, so two on one page don't share section ids.
  const base = useId();
  const anchor = (id: string) => `${base}scorecard-${id}`;
  return (
    <div className={styles.scorecard} data-slot="aesthetic-scorecard">
      <h2 className={styles.title}>{text.title}</h2>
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
