import { ImageIcon, Inbox } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { text } from "../design-application/definition.ts";
import type { InspirationCard } from "./schema.ts";
import type { Look, SharedLook } from "./traits.ts";
import styles from "./graphic.module.css";

type Vars = CSSProperties & Record<`--${string}`, string | undefined>;

const TONES = ["okay", "warn", "late"] as const;
const TRAIL = ["faint", "half", "full"] as const;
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

function StatusScene({ tint, solid }: Extract<Look, { kind: "status" }>) {
  const style: Vars = { "--tint": percent(tint) };
  return (
    <span className={styles.row}>
      {TONES.map((tone) => (
        <span
          key={tone}
          className={styles.status}
          data-tone={tone}
          data-solid={solid || undefined}
          style={style}
        />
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

function TypefaceScene({ heading, body }: Extract<Look, { kind: "typeface" }>) {
  return (
    <span className={styles.type}>
      <span className={styles.specimen} data-family={heading}>
        {text.pictures.specimen}
      </span>
      <span className={styles.body} data-family={body}>
        {text.pictures.body}
      </span>
    </span>
  );
}

function Scene({ look, sample }: { look: Look; sample: string }) {
  switch (look.kind) {
    case "corners":
      return (
        <span
          className={styles.corners}
          style={{ "--corner-radius": px(look.radius) } as Vars}
        />
      );
    case "tone":
      return (
        <span className={styles.tone} data-voice={look.voice}>
          {look.heading && <span className={styles.heading} />}
          <Lines count={2} />
        </span>
      );
    case "status":
      return <StatusScene {...look} />;
    case "accent":
      return (
        <span
          className={styles.accentPanel}
          style={{ "--tint": percent(look.tint) } as Vars}
        >
          <Lines count={3} accent={look.bar} />
        </span>
      );
    case "empty-states":
      return <EmptyStatesScene {...look} />;
    case "motion":
      return (
        <span className={styles.motion} data-motion={look.motion}>
          {TRAIL.map((step) => (
            <span key={step} className={styles.dot} data-step={step} />
          ))}
        </span>
      );
    case "typeface":
      return <TypefaceScene {...look} />;
    case "layout":
      return <LayoutScene {...look} />;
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
          {sample}
        </span>
      );
    case "vocabulary":
      return <span className={styles.words}>{look.sample}</span>;
    case "spacing":
      return (
        <span
          className={styles.spacing}
          style={{ "--gap": px(look.gap) } as Vars}
        >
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
  shared,
}: {
  children: ReactNode;
  decorative?: boolean;
  shared?: SharedLook;
}) {
  let corner: string | undefined;
  if (shared?.corner !== undefined) corner = px(shared.corner);
  return (
    <span
      className={styles.graphic}
      data-gray={shared?.gray === true || undefined}
      style={{ "--look-corner": corner } as Vars}
      aria-hidden={decorative || undefined}
    >
      {children}
    </span>
  );
}

export function TraitGraphic({
  look,
  shared,
}: {
  look: Look;
  shared: SharedLook;
}) {
  return (
    <Panel shared={shared}>
      <Scene look={look} sample={shared.sample} />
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
