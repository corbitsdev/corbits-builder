import { useRef, useState, type PointerEvent } from "react";
import { Button } from "@corbits/react-ui";
import { Minus, Plus } from "lucide-react";
import { cuts, type Size } from "./fit.ts";
import {
  picturesOf,
  titleOf,
  type FormFactor,
  type Picture,
} from "./products.tsx";
import {
  Approval,
  Device,
  FormFactorName,
  ratioOf,
  Room,
  type Review,
} from "./room.tsx";
import styles from "./layouts.module.css";

const GAP = 20;
const BETWEEN = 56;
const HEAD = 40;
const NAME = 24;
const ROW_GAP = 32;

type Block = {
  own: FormFactor;
  lines: readonly (readonly Picture[])[];
  picture: number;
};
type BoardRow = { blocks: readonly Block[]; tall: number };

const lined = (pictures: readonly Picture[], lines: number) => {
  const each = Math.ceil(pictures.length / lines);
  return Array.from({ length: Math.ceil(pictures.length / each) }, (_, line) =>
    pictures.slice(line * each, (line + 1) * each),
  );
};

function eachWay(counts: readonly number[]): (readonly number[])[] {
  const [first, ...rest] = counts;
  if (first === undefined) return [[]];
  return Array.from({ length: first }, (_, index) => index + 1).flatMap((one) =>
    eachWay(rest).map((others) => [one, ...others]),
  );
}

/** One row of form factors as tall as fills the board's width, each in as many lines as it was given. */
function boardRow(
  row: readonly FormFactor[],
  lines: readonly number[],
  shell: boolean,
  width: number,
): BoardRow {
  const parts = row.map((own, index) => {
    const own_ = lined(picturesOf(own), lines[index] ?? 1);
    const across = Math.max(...own_.map((line) => line.length));
    const ratio = ratioOf(own, shell);
    return {
      own,
      lines: own_,
      grow: (across * ratio) / own_.length,
      fixed:
        GAP * (across - 1) -
        (across * ratio * (own_.length * NAME + (own_.length - 1) * GAP)) /
          own_.length,
      still: own_.length * NAME + (own_.length - 1) * GAP,
    };
  });
  const tall =
    (width -
      BETWEEN * (row.length - 1) -
      parts.reduce((sum, { fixed }) => sum + fixed, 0)) /
    parts.reduce((sum, { grow }) => sum + grow, 0);
  return {
    tall,
    blocks: parts.map((part) => ({
      own: part.own,
      lines: part.lines,
      picture: (tall - part.still) / part.lines.length,
    })),
  };
}

/** Tries every way to place the form factors and keeps the one that shows the most of the designs. */
function arrange(
  formFactors: readonly FormFactor[],
  shell: boolean,
  room: Size,
) {
  let best: { rows: readonly BoardRow[]; worth: number } | undefined;
  // In the order given, or from narrow to wide, whichever packs better.
  const byShape = [...formFactors].sort(
    (a, b) => ratioOf(a, shell) - ratioOf(b, shell),
  );
  const tries = [formFactors, byShape].flatMap((order) =>
    cuts(order).map((cut) => ({ order, cut })),
  );
  for (const { order, cut } of tries) {
    for (const ways of eachWay(
      order.map((own) => Math.min(3, picturesOf(own).length)),
    )) {
      // Three pictures in two lines leaves one alone under a hole; more than that reads as lines.
      if (
        order.length > 1 &&
        order.some(
          (own, index) => ways[index] === 2 && picturesOf(own).length === 3,
        )
      )
        continue;
      let at = 0;
      const rows = cut.map((row) => {
        const lines = ways.slice(at, at + row.length);
        at += row.length;
        return boardRow(row, lines, shell, room.width);
      });
      const fixed = cut.length * HEAD + (cut.length - 1) * ROW_GAP;
      const tall = rows.reduce((sum, row) => sum + row.tall, 0);
      const squeeze = Math.min(1, (room.height - fixed) / tall);
      const fitted = rows.map((row) => {
        const target = row.tall * squeeze;
        return {
          tall: target,
          blocks: row.blocks.map((block) => {
            const count = block.lines.length;
            const cap = block.own.height * (block.own.width < 300 ? 1.3 : 1);
            return {
              ...block,
              picture: Math.min(
                cap,
                (target - count * NAME - (count - 1) * GAP) / count,
              ),
            };
          }),
        };
      });
      const sides = fitted.flatMap((row) =>
        row.blocks.map(({ own, picture }) =>
          Math.sqrt(Math.max(0, picture) ** 2 * ratioOf(own, shell)),
        ),
      );
      // The smallest counts most, so no form factor is starved to make another large.
      const worth =
        3 * Math.min(...sides) +
        sides.reduce((sum, side) => sum + side, 0) / sides.length;
      if (best === undefined || worth > best.worth)
        best = { rows: fitted, worth };
    }
  }
  return best?.rows ?? [];
}

/** The board's contents, apart from its moving and zooming, so those do not lay it out again. */
function World({
  review,
  width,
  height,
}: {
  review: Review;
  width: number;
  height: number;
}) {
  return (
    <>
      {arrange(review.product.formFactors, review.shell, { width, height }).map(
        (row) => {
          // What the pictures leave of the width goes into the gaps between them, up to a point.
          const across = row.blocks.map(({ lines }) =>
            Math.max(...lines.map((line) => line.length)),
          );
          const used = row.blocks.reduce(
            (sum, { own, picture }, index) =>
              sum +
              ratioOf(own, review.shell) * picture * (across[index] ?? 1) +
              GAP * ((across[index] ?? 1) - 1),
            BETWEEN * (row.blocks.length - 1),
          );
          const gaps = across.reduce((sum, count) => sum + count, 0);
          const loose = Math.max(0, (width - used) / (gaps + 1));
          const gap = GAP + Math.min(44, loose);
          return (
            <div
              key={row.blocks.map(({ own }) => own.id).join()}
              className={styles.boardRow}
              style={{ gap: BETWEEN + Math.min(88, loose) }}
            >
              {row.blocks.map(({ own, lines, picture: tall }) => (
                <section key={own.id}>
                  <header style={{ height: HEAD }}>
                    <FormFactorName of={own} />
                    <Approval review={review} of={own} />
                  </header>
                  <div className={styles.boardLines} style={{ gap: GAP }}>
                    {lines.map((line) => (
                      <div
                        key={line[0]?.key}
                        className={styles.boardLine}
                        style={{ gap }}
                      >
                        {line.map((picture) => (
                          <div key={picture.key} className={styles.artboard}>
                            <span
                              style={{
                                height: NAME,
                                minWidth: `calc(100% + ${String(gap - 8)}px)`,
                              }}
                            >
                              {titleOf(picture)}
                            </span>
                            <Device
                              picture={picture}
                              review={review}
                              box={{ width: width, height: tall }}
                            />
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          );
        },
      )}
    </>
  );
}

/** Everything laid out on a canvas to move around and zoom, as in a design tool. */
export function Board({ review }: { review: Review }) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const held = useRef<{ x: number; y: number } | undefined>(undefined);
  const drag = (event: PointerEvent) => {
    if (held.current === undefined) return;
    setPan({
      x: event.clientX - held.current.x,
      y: event.clientY - held.current.y,
    });
  };
  return (
    <Room
      review={review}
      middle={
        <div className={styles.zoom}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Zoom out"
            onClick={() => setZoom(Math.max(0.5, zoom / 1.25))}
          >
            <Minus size={16} aria-hidden="true" />
          </Button>
          <button
            type="button"
            aria-label="Zoom to fit"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
          >
            {zoom === 1 ? "Fit" : `${String(Math.round(zoom * 100))}%`}
          </button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Zoom in"
            onClick={() => setZoom(Math.min(4, zoom * 1.25))}
          >
            <Plus size={16} aria-hidden="true" />
          </Button>
        </div>
      }
    >
      {(room) => {
        const inner = { width: room.width - 64, height: room.height - 48 };
        return (
          <div
            className={styles.board}
            style={{ height: room.height }}
            onPointerDown={(event) => {
              held.current = {
                x: event.clientX - pan.x,
                y: event.clientY - pan.y,
              };
            }}
            onPointerMove={drag}
            onPointerUp={() => (held.current = undefined)}
            onPointerLeave={() => (held.current = undefined)}
          >
            <div
              className={styles.boardWorld}
              style={{
                gap: ROW_GAP,
                transform: `translate(${String(pan.x)}px, ${String(pan.y)}px) scale(${String(zoom)})`,
              }}
            >
              <World
                review={review}
                width={inner.width}
                height={inner.height}
              />
            </div>
          </div>
        );
      }}
    </Room>
  );
}
