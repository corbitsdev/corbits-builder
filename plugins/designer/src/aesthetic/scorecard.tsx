import { useEffect, useId, useRef, type ReactNode, type Ref } from "react";
import {
  fontSheetsOf,
  type Scheme,
} from "@corbits-builder/schemas/theme-tokens";
import { CommentLayer } from "@corbits-builder/plugin-ui/comment-layer";
import type { Comments } from "@corbits-builder/plugin-ui/comments";
import { text } from "../design-application/definition.ts";
import { InspirationGraphic, TraitGraphic } from "./graphic.tsx";
import {
  SLIDER_IDS,
  type DesignOverrides,
  type SliderValues,
} from "./schema.ts";
import { TraitCard, type TraitCardProps } from "./trait-card.tsx";
import {
  buttonLabel,
  commentsOnCards,
  inspirationKey,
  pictures,
  scorecard,
  wordsOn,
} from "./traits.ts";
import styles from "./scorecard.module.css";

type Part = {
  id: string;
  heading: ReactNode;
  aside?: ReactNode;
  summary: string;
  cards: readonly TraitCardProps[];
  wideFirst: boolean;
};

type Props = {
  sliders: SliderValues;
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

function scrollTo(section: Element) {
  let behavior: ScrollBehavior = "smooth";
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    behavior = "auto";
  // On a phone a section can be taller than the page, and "nearest" from below stops at its end.
  let block: ScrollLogicalPosition = "nearest";
  if (section.getBoundingClientRect().top < 0) block = "start";
  section.scrollIntoView({ behavior, block });
}

function outline(card: Element) {
  const ring = "0 0 0 2px var(--wb-action)";
  card.animate(
    [
      { boxShadow: ring },
      { boxShadow: ring, offset: 0.6 },
      { boxShadow: "0 0 0 2px transparent" },
    ],
    { duration: 1600, easing: "ease-out" },
  );
}

/**
 * Shows what a moved slider did: brings its section into view and outlines each card it redrew,
 * which can be in any section, since a slider also changes the suggested colors and fonts.
 */
function useMovedSlider(sliders: SliderValues, drawn: Map<string, string>) {
  const sheet = useRef<HTMLDivElement>(null);
  const shown = useRef({ sliders, drawn });
  useEffect(() => {
    const before = shown.current;
    shown.current = { sliders, drawn };
    const moved = SLIDER_IDS.find((id) => before.sliders[id] !== sliders[id]);
    if (moved === undefined) return;
    const section = sheet.current?.querySelector(`[data-section="${moved}"]`);
    if (section) scrollTo(section);
    for (const [key, picture] of drawn) {
      if (before.drawn.get(key) === picture) continue;
      const card = sheet.current?.querySelector(`[data-card="${key}"]`);
      if (card) outline(card);
    }
  }, [sliders, drawn]);
  return sheet;
}

function Section({
  id,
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
      className={styles.section}
      data-section={id}
      aria-labelledby={`${anchor}-title`}
    >
      <header className={styles.sectionHead}>
        <h3 id={`${anchor}-title`} className={styles.lead}>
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

export function Scorecard({
  sliders,
  look,
  value,
  onChange,
  disabled = false,
}: Props) {
  const sections = scorecard(sliders, value.cardOverrides);
  const label = buttonLabel(sections);
  const sheet = useMovedSlider(sliders, pictures(sections, look));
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
    cards: section.cards.map((card) => ({
      target: card.key,
      graphic: (
        <TraitGraphic
          look={card.look}
          gray={card.gray}
          inked={card.inked}
          raised={card.raised}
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
      <Sheet ref={sheet} parts={parts} />
    </CommentLayer>
  );
}

function Sheet({
  ref,
  parts,
}: {
  ref: Ref<HTMLDivElement>;
  parts: readonly Part[];
}) {
  // Prefixed per scorecard, so two on one page do not share section ids.
  const base = useId();
  const anchor = (id: string) => `${base}scorecard-${id}`;
  return (
    <div ref={ref} className={styles.scorecard} data-slot="aesthetic-scorecard">
      {parts.map((part) => (
        <Section key={part.id} anchor={anchor(part.id)} {...part} />
      ))}
    </div>
  );
}
