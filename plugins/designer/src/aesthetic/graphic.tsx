import { ImageIcon, Inbox } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import type { Scheme } from "@corbits-builder/schemas/theme-tokens";
import { text } from "../design-application/definition.ts";
import type { InspirationCard } from "./schema.ts";
import type { Look } from "./traits.ts";
import styles from "./graphic.module.css";

type Vars = CSSProperties & Record<`--${string}`, string>;

const STATUSES = ["success", "warning"] as const;
const TRAIL = ["faint", "half", "full"] as const;
const NO_IMAGES = ["first", "second"] as const;
const SPACED_LINES = ["first", "second", "third"] as const;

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

function StatusScene() {
  return (
    <span className={styles.row}>
      {STATUSES.map((status) => (
        <span key={status} className={styles.status} data-status={status} />
      ))}
    </span>
  );
}

function EmptyStatesScene({ scene }: Extract<Look, { kind: "empty-states" }>) {
  if (scene === "icon")
    return (
      <Inbox className={styles.icon} size={36} strokeWidth={1.5} aria-hidden />
    );
  if (scene === "text")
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
      data-lively={scene === "lively-shapes" || undefined}
    >
      <span className={styles.circle} />
      <span className={styles.triangle} />
      <span className={styles.square} />
    </span>
  );
}

function LayoutScene(look: Extract<Look, { kind: "layout" }>) {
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
}

function TypefaceScene() {
  return (
    <span className={styles.type}>
      <span className={styles.specimen}>{text.pictures.specimen}</span>
      <span className={styles.body}>{text.pictures.body}</span>
    </span>
  );
}

function Scene({
  look,
  label,
  gray,
  inked,
  raised,
}: {
  look: Look;
  label: string;
  gray: boolean;
  inked: boolean;
  raised: boolean;
}) {
  switch (look.kind) {
    case "corners":
      return <span className={styles.corners} />;
    case "tone":
      return (
        <span className={styles.tone} data-voice={look.voice}>
          {look.heading && <span className={styles.heading} />}
          <Lines count={2} />
        </span>
      );
    case "status":
      return <StatusScene />;
    case "accent":
      return (
        <span className={styles.accentPanel}>
          <Lines count={3} accent={look.bar} />
        </span>
      );
    case "empty-states":
      return <EmptyStatesScene {...look} />;
    case "motion":
      return (
        <span className={styles.motion}>
          {TRAIL.map((step) => (
            <span key={step} className={styles.dot} data-step={step} />
          ))}
        </span>
      );
    case "typeface":
      return <TypefaceScene />;
    case "layout":
      return <LayoutScene {...look} />;
    case "decoration":
      return (
        <span
          className={styles.decoration}
          data-decoration={look.decoration}
          data-gray={gray || undefined}
          data-raised={raised || undefined}
        >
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
          data-inked={inked || undefined}
        >
          <span className={styles.buttonLabel}>{label}</span>
        </span>
      );
    case "vocabulary":
      return <span className={styles.words}>{look.sample}</span>;
    case "spacing":
      return (
        <span className={styles.spacing}>
          {SPACED_LINES.map((line) => (
            <span key={line} className={styles.bar} />
          ))}
        </span>
      );
  }
}

// The grey panel every card's picture sits on. A picture is decoration and hidden from assistive
// tech; a quote is the person's own words and is on the card nowhere else, so it is read.
function Panel({
  children,
  decorative = true,
  vars,
}: {
  children: ReactNode;
  decorative?: boolean;
  vars?: Vars;
}) {
  return (
    <span
      className={styles.graphic}
      aria-hidden={decorative || undefined}
      data-design={vars !== undefined || undefined}
      style={vars}
    >
      {children}
    </span>
  );
}

/** Draws in the design's own tokens, so a picture shows what the design will be. */
export function TraitGraphic({
  look,
  gray,
  inked,
  raised,
  words,
  label,
  tokens,
}: {
  look: Look;
  /** Whether the app's surfaces are gray, which its panels then are too. */
  gray: boolean;
  /** Whether a comment colored the buttons, which an outline then shows. */
  inked: boolean;
  /** Whether a comment gave the panels a shadow. */
  raised: boolean;
  /** Shown in place of the picture. */
  words: string | undefined;
  label: string;
  tokens: Scheme;
}) {
  const vars: Vars = Object.fromEntries(
    Object.entries(tokens).map(([name, value]) => [`--${name}`, value]),
  );
  return (
    <Panel vars={vars} decorative={words === undefined}>
      {words === undefined ? (
        <Scene
          look={look}
          label={label}
          gray={gray}
          inked={inked}
          raised={raised}
        />
      ) : (
        <span className={styles.words}>{words}</span>
      )}
    </Panel>
  );
}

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
