import { useId, type ReactNode } from "react";
import {
  fontSheetsOf,
  type Scheme,
} from "@corbits-builder/schemas/theme-tokens";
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
import { AestheticSlider } from "./slider.tsx";
import { TraitCard, type TraitCardProps } from "./trait-card.tsx";
import {
  commentsOnCards,
  inspirationKey,
  scorecard,
  wordsOn,
} from "./traits.ts";
import styles from "./scorecard.module.css";

type Part = {
  id: string;
  heading: ReactNode;
  aside?: ReactNode;
  summary: string;
  slider?: ReactNode;
  cards: readonly TraitCardProps[];
  wideFirst: boolean;
};

type Props = {
  sliders: SliderValues;
  onSliders?: (values: SliderValues) => void;
  /** The design as it stands, which the pictures draw. */
  look: Scheme;
  value: DesignOverrides;
  onChange?: (value: DesignOverrides) => void;
  disabled?: boolean;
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
  slider,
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
      {slider}
      <div className={styles.cards}>
        {cards.map((card, index) => (
          <TraitCard key={card.target} {...card} wide={wide[index] ?? false} />
        ))}
      </div>
    </section>
  );
}

type Card = ReturnType<typeof scorecard>[number]["cards"][number];

// The words on a button, as the vocabulary card shows them.
function buttonLabel(cards: readonly Card[]): string {
  for (const { look, sample } of cards)
    if (look.kind === "vocabulary") return sample ?? look.sample;
  throw new Error("No slider has a vocabulary card");
}

export function Scorecard({
  sliders,
  onSliders,
  look,
  value,
  onChange,
  disabled = false,
}: Props) {
  const sections = scorecard(sliders, value.cardOverrides);
  const label = buttonLabel(sections.flatMap(({ cards }) => cards));
  const resetCard = (key: string) => {
    const { [key]: _removed, ...cardOverrides } = value.cardOverrides ?? {};
    onChange?.({ ...value, cardOverrides });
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
      <span className={styles.strength}>{text.strength[section.strength]}</span>
    ),
    summary: section.summary,
    slider: (
      <AestheticSlider
        {...section.slider}
        position={section.position}
        onMove={(position) =>
          onSliders?.({ ...sliders, [section.id]: position })
        }
        disabled={disabled}
      />
    ),
    cards: section.cards.map((card) => ({
      target: card.key,
      graphic: (
        <TraitGraphic
          look={card.look}
          words={wordsOn(card)}
          label={label}
          tokens={look}
        />
      ),
      title: card.title,
      not: card.not,
      ...(card.customized && {
        source: text.customized,
        reset: { disabled, onReset: () => resetCard(card.key) },
      }),
    })),
    // The design alternates the wide card down the page.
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
      {fontSheetsOf([look]).map((href) => (
        <link key={href} rel="stylesheet" href={href} precedence="default" />
      ))}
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
  // Prefixed per scorecard, so two on one page do not share section ids.
  const base = useId();
  const anchor = (id: string) => `${base}scorecard-${id}`;
  return (
    <div className={styles.scorecard} data-slot="aesthetic-scorecard">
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
