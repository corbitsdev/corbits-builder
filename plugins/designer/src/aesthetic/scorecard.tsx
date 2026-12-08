/**
 * The aesthetic scorecard: what the four sliders mean for the design, a section per slider, and
 * what Builder took from the person's own words. Any spot on any card takes a comment.
 */
import type { ReactNode } from "react";
import { CommentLayer } from "@corbits-builder/plugin-ui/comment-layer";
import type { Comments } from "@corbits-builder/plugin-ui/comments";
import { AlsoGraphic, TraitGraphic } from "./graphic.tsx";
import { STOPS, type AlsoCard, type Position } from "./schema.ts";
import { text } from "./text.ts";
import { TraitCard, type TraitCardProps } from "./trait-card.tsx";
import { alsoKey, scorecard, type Positions } from "./traits.ts";
import styles from "./scorecard.module.css";

/** Which cards span two columns, so every row of four is full. */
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
          data-on={stop === position ? "" : undefined}
        />
      ))}
    </span>
  );
}

const sectionId = (id: string) => `scorecard-${id}`;

function goTo(id: string) {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document
    .getElementById(sectionId(id))
    ?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
}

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

function Section({ id, heading, aside, summary, cards, wideFirst }: Part) {
  const wide = wideCards(cards.length, wideFirst);
  return (
    <section
      id={sectionId(id)}
      className={styles.section}
      aria-labelledby={`${sectionId(id)}-title`}
    >
      <header className={styles.sectionHead}>
        <h3 id={`${sectionId(id)}-title`} className={styles.lead}>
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

type Props = {
  positions: Positions;
  also?: readonly AlsoCard[];
  /** Keys of the cards changed since the last round. */
  updated?: readonly string[];
  comments: Comments;
  onComments: (comments: Comments) => void;
  disabled?: boolean;
};

export function Scorecard({
  positions,
  also = [],
  updated = [],
  comments,
  onComments,
  disabled = false,
}: Props) {
  const sections = scorecard(positions);
  const parts: Part[] = sections.map((section) => ({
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
        {section.strongly ? text.strongly : text.somewhat}
        <Meter position={section.position} />
      </span>
    ),
    summary: section.summary,
    cards: section.cards.map((card) => ({
      target: card.key,
      graphic: <TraitGraphic kind={card.kind} position={card.position} />,
      title: card.title,
      not: card.not,
      updated: updated.includes(card.key),
    })),
    wideFirst: false,
  }));
  const shownAlso = also.slice(0, 4);
  if (shownAlso.length > 0)
    parts.push({
      id: "also",
      heading: text.also,
      summary: text.alsoSummary,
      cards: shownAlso.map((card) => ({
        target: alsoKey(card),
        graphic: <AlsoGraphic card={card} />,
        source: text.sources[card.source],
        title: card.title,
        not: card.from,
        updated: updated.includes(alsoKey(card)),
      })),
      wideFirst: true,
    });

  return (
    <CommentLayer
      value={comments}
      onChange={onComments}
      words={text}
      disabled={disabled}
    >
      <div className={styles.scorecard}>
        <h2 className={styles.title}>{text.title}</h2>
        <nav className={styles.chips}>
          {sections.map((section) => (
            <button
              key={section.id}
              type="button"
              className={styles.chip}
              aria-label={text.goTo(section.lead)}
              onClick={() => goTo(section.id)}
            >
              {section.lead}
              <Meter position={section.position} />
            </button>
          ))}
        </nav>
        {parts.map((part) => (
          <Section key={part.id} {...part} />
        ))}
      </div>
    </CommentLayer>
  );
}
