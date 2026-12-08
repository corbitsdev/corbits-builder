/**
 * The picture at the top of each scorecard card. Eight kinds draw the card's own value (a corner
 * radius, a shadow, a weight, a size); the other six draw a small scene that changes with the stop.
 */
import { ImageIcon, Inbox } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import {
  atStop,
  type AlsoCard,
  type AtEachStop,
  type Position,
} from "./schema.ts";
import type { Kind } from "./traits.ts";
import styles from "./graphic.module.css";

// The values the scorecard doc sets for each stop. Where the doc gives a scale, the picture uses
// its largest step, the one a person notices first.
const RADIUS: AtEachStop<number> = [28, 16, 10, 6];
const STATUS_TINT: AtEachStop<number> = [12, 18, 28, 100];
const ACCENT_TINT: AtEachStop<number> = [18, 12, 6, 0];
const ACCENT_BAR: AtEachStop<number> = [100, 60, 25, 0];
const BLOCKS: AtEachStop<number> = [3, 3, 4, 0];
const WEIGHT: AtEachStop<number> = [400, 500, 600, 700];
const BODY: AtEachStop<number> = [17, 16, 15, 14];
const BUTTON: AtEachStop<{ height: number; label: number }> = [
  { height: 48, label: 16 },
  { height: 44, label: 15 },
  { height: 40, label: 14 },
  { height: 36, label: 13 },
];
const WORDING: AtEachStop<string> = [
  "Pay for your order",
  "Pay now",
  "Settle invoice",
  "Settle AP, net 30",
];
const STATUSES = ["Paid", "Due", "Late"] as const;

const vars = (values: Record<string, string | number>) =>
  values as CSSProperties;

function Lines({ count, accent = 0 }: { count: number; accent?: number }) {
  return (
    <span className={styles.lines}>
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          className={styles.bar}
          data-accent={index === count - 1 && accent > 0 ? "" : undefined}
          style={vars({ "--accent-width": `${String(accent)}%` })}
        />
      ))}
    </span>
  );
}

function Scene({ kind, position }: { kind: Kind; position: Position }) {
  switch (kind) {
    case "corners":
      return (
        <span
          className={styles.corners}
          style={vars({ "--radius": `${String(atStop(RADIUS, position))}px` })}
        />
      );
    case "shadows":
      return <span className={styles.shadows} data-position={position} />;
    case "status":
      return (
        <span className={styles.row}>
          {STATUSES.map((status) => (
            <span
              key={status}
              className={styles.status}
              data-status={status}
              data-solid={position === 4 ? "" : undefined}
              style={vars({
                "--tint": `${String(atStop(STATUS_TINT, position))}%`,
              })}
            >
              {status}
            </span>
          ))}
        </span>
      );
    case "background":
      return (
        <span className={styles.page} data-tone={position}>
          <span className={styles.sheet}>
            <Lines count={2} />
          </span>
        </span>
      );
    case "accent":
      return (
        <span
          className={styles.accentPanel}
          style={vars({
            "--tint": `${String(atStop(ACCENT_TINT, position))}%`,
          })}
        >
          <Lines count={3} accent={atStop(ACCENT_BAR, position)} />
        </span>
      );
    case "motion":
      return (
        <span className={styles.motion} data-position={position}>
          <span className={styles.dot} />
        </span>
      );
    case "empty-states":
      if (position <= 2)
        return (
          <span
            className={styles.shapes}
            data-lively={position === 1 ? "" : undefined}
          >
            <span className={styles.circle} />
            <span className={styles.triangle} />
            <span className={styles.square} />
          </span>
        );
      if (position === 3)
        return (
          <Inbox
            className={styles.icon}
            size={36}
            strokeWidth={1.5}
            aria-hidden
          />
        );
      return (
        <span className={styles.plainEmpty}>
          <span className={styles.heading} />
          <span className={styles.bar} />
          <span className={styles.smallButton} />
        </span>
      );
    case "typeface":
      return (
        <span className={styles.type} data-family={position}>
          <span className={styles.specimen}>Aa</span>
          <span className={styles.body}>Body text</span>
        </span>
      );
    case "heading-weight":
      return (
        <span
          className={styles.specimen}
          style={{ fontWeight: atStop(WEIGHT, position) }}
        >
          Aa
        </span>
      );
    case "lines":
      return (
        <span className={styles.ruled} data-position={position}>
          {Array.from({ length: 4 }, (_, index) => (
            <span key={index} className={styles.ruledRow}>
              <span className={styles.bar} />
              {position === 3 && <span className={styles.bar} />}
            </span>
          ))}
        </span>
      );
    case "layout":
      return (
        <span className={styles.layout} data-position={position}>
          {position === 4 ? (
            <>
              <span className={styles.bigNumber}>42</span>
              <Lines count={3} />
            </>
          ) : (
            Array.from({ length: atStop(BLOCKS, position) }, (_, index) => (
              <span key={index} className={styles.block} />
            ))
          )}
        </span>
      );
    case "text-size":
      return (
        <span
          className={styles.sample}
          style={{ fontSize: atStop(BODY, position) }}
        >
          Your order is ready
        </span>
      );
    case "buttons": {
      const { height, label } = atStop(BUTTON, position);
      return (
        <span
          className={styles.button}
          data-position={position}
          style={{ height, fontSize: label }}
        >
          Pay now
        </span>
      );
    }
    case "wording":
      return <span className={styles.words}>{atStop(WORDING, position)}</span>;
  }
}

// The grey panel every card's picture sits on.
function Panel({ children }: { children: ReactNode }) {
  return (
    <span className={styles.graphic} aria-hidden="true">
      {children}
    </span>
  );
}

export function TraitGraphic({
  kind,
  position,
}: {
  kind: Kind;
  position: Position;
}) {
  return (
    <Panel>
      <Scene kind={kind} position={position} />
    </Panel>
  );
}

/** An Also card's picture: what the person shared, or their own words in quotes. */
export function AlsoGraphic({ card }: { card: AlsoCard }) {
  if (card.source === "inspiration")
    return (
      <Panel>
        <span className={styles.row}>
          {(card.images ?? [undefined, undefined]).map((image, index) =>
            image === undefined ? (
              <span key={index} className={styles.thumb}>
                <ImageIcon size={18} strokeWidth={1.5} />
              </span>
            ) : (
              <img key={index} className={styles.thumb} src={image} alt="" />
            ),
          )}
        </span>
      </Panel>
    );
  return (
    <Panel>
      <span className={styles.quote} data-source={card.source}>
        {card.source === "said"
          ? `“${card.quote ?? card.title}”`
          : (card.quote ?? card.title)}
      </span>
    </Panel>
  );
}
