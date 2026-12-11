import { ImageIcon, Inbox } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import type { InspirationCard } from "./schema.ts";
import { text } from "./text.ts";
import type { Look } from "./traits.ts";
import styles from "./graphic.module.css";

type Vars = CSSProperties & Record<`--${string}`, string>;

type Tone = keyof typeof text.pictures.statuses;

const TONES: readonly Tone[] = ["okay", "warn", "late"];
const NO_IMAGES = ["first", "second"] as const;
const SPACED_LINES = ["first", "second", "third"] as const;

const px = (value: number) => `${String(value)}px`;
const percent = (value: number) => `${String(value)}%`;

function Lines({ count, accent = 0 }: { count: number; accent?: number }) {
  const style: Vars = { "--accent-width": percent(accent) };
  return (
    <span className={styles.lines}>
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          className={styles.bar}
          data-accent={(index === count - 1 && accent > 0) || undefined}
          style={style}
        />
      ))}
    </span>
  );
}

function Scene({ look }: { look: Look }) {
  switch (look.kind) {
    case "corners": {
      const style: Vars = { "--corner-radius": px(look.radius) };
      return <span className={styles.corners} style={style} />;
    }
    case "tone":
      return (
        <span className={styles.tone} data-voice={look.voice}>
          {look.heading && <span className={styles.heading} />}
          <Lines count={2} />
        </span>
      );
    case "status": {
      const style: Vars = { "--tint": percent(look.tint) };
      return (
        <span className={styles.row}>
          {TONES.map((tone) => (
            <span
              key={tone}
              className={styles.status}
              data-tone={tone}
              data-solid={look.solid || undefined}
              style={style}
            >
              {text.pictures.statuses[tone]}
            </span>
          ))}
        </span>
      );
    }
    case "accent": {
      const style: Vars = { "--tint": percent(look.tint) };
      return (
        <span className={styles.accentPanel} style={style}>
          <Lines count={3} accent={look.bar} />
        </span>
      );
    }
    case "empty-states":
      if (look.scene === "icon")
        return (
          <Inbox
            className={styles.icon}
            size={36}
            strokeWidth={1.5}
            aria-hidden
          />
        );
      if (look.scene === "text")
        return (
          <span className={styles.plainEmpty}>
            <span className={styles.heading} />
            <span className={styles.bar} />
            <span className={styles.smallButton} />
          </span>
        );
      return (
        <span
          className={styles.shapes}
          data-lively={look.scene === "lively-shapes" || undefined}
        >
          <span className={styles.circle} />
          <span className={styles.triangle} />
          <span className={styles.square} />
        </span>
      );
    case "motion":
      return (
        <span className={styles.motion} data-motion={look.motion}>
          <span className={styles.dot} />
        </span>
      );
    case "typeface":
      return (
        <span className={styles.type}>
          <span className={styles.specimen} data-family={look.heading}>
            {text.pictures.specimen}
          </span>
          <span className={styles.body} data-family={look.body}>
            {text.pictures.body}
          </span>
        </span>
      );
    case "layout":
      if (look.layout === "uneven")
        return (
          <span className={styles.layout} data-layout={look.layout}>
            <span className={styles.bigNumber}>{text.pictures.figure}</span>
            <Lines count={3} />
          </span>
        );
      return (
        <span className={styles.layout} data-layout={look.layout}>
          {Array.from({ length: look.blocks }, (_, index) => (
            <span key={index} className={styles.block} />
          ))}
        </span>
      );
    case "decoration":
      return (
        <span className={styles.decoration} data-decoration={look.decoration}>
          <span className={styles.heading} />
          <span className={styles.rule} />
          <span className={styles.bar} />
        </span>
      );
    case "buttons":
      return (
        <span
          className={styles.button}
          data-style={look.style}
          style={{ height: look.height, fontSize: look.label }}
        >
          {text.pictures.button}
        </span>
      );
    case "vocabulary":
      return <span className={styles.words}>{look.sample}</span>;
    case "spacing": {
      const style: Vars = { "--gap": px(look.gap) };
      return (
        <span className={styles.spacing} style={style}>
          {SPACED_LINES.map((line) => (
            <span key={line} className={styles.bar} />
          ))}
        </span>
      );
    }
  }
}

// The grey panel every card's picture sits on. A picture is decoration and hidden from assistive
// tech; a quote is the person's own words and is on the card nowhere else, so it is read.
function Panel({
  children,
  decorative = true,
}: {
  children: ReactNode;
  decorative?: boolean;
}) {
  return (
    <span className={styles.graphic} aria-hidden={decorative || undefined}>
      {children}
    </span>
  );
}

/** The picture at the top of a scorecard card, drawn from the look sliders.json gives it. */
export function TraitGraphic({ look }: { look: Look }) {
  return (
    <Panel>
      <Scene look={look} />
    </Panel>
  );
}

// Pictures the person shared, or two empty frames where none came through.
function Thumbs({ images }: { images: readonly string[] | undefined }) {
  if (images === undefined)
    return NO_IMAGES.map((frame) => (
      <span key={frame} className={styles.thumb}>
        <ImageIcon size={18} strokeWidth={1.5} />
      </span>
    ));
  return images.map((image) => (
    <img key={image} className={styles.thumb} src={image} alt="" />
  ));
}

/** An inspiration card's picture: what the person shared, or their own words. */
export function InspirationGraphic({ card }: { card: InspirationCard }) {
  switch (card.source) {
    case "inspiration":
      return (
        <Panel>
          <span className={styles.row}>
            <Thumbs images={card.images} />
          </span>
        </Panel>
      );
    case "said":
      return (
        <Panel decorative={false}>
          <span className={styles.quote}>
            {text.pictures.quote(card.quote)}
          </span>
        </Panel>
      );
    case "objected":
      return (
        <Panel decorative={false}>
          <span className={styles.quote} data-source="objected">
            {card.quote}
          </span>
        </Panel>
      );
  }
}
