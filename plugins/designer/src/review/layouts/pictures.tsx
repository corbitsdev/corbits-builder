import type { ReactNode } from "react";
import { packEvenly, type Size } from "./fit.ts";
import type { Picture } from "./products.tsx";
import { Caption, Device, itemOf, tallestOf, type Review } from "./room.tsx";
import styles from "./layouts.module.css";

export type Group = {
  key: string;
  title?: ReactNode;
  pictures: readonly Picture[];
};

const GAP = 16;
const TITLE = 32;
const CAPTION = 32;
const TILE = 16;

/**
 * Groups of pictures laid out to fill the room: all one height, as many rows as makes them largest,
 * and what is left of a row shared out evenly.
 */
export function EvenPictures({
  groups,
  review,
  room,
  tiles = false,
  least = 170,
  groupGap = 32,
  fill = true,
}: {
  groups: readonly Group[];
  review: Review;
  room: Size;
  tiles?: boolean;
  least?: number;
  groupGap?: number;
  /** Take the whole height given, or only what the pictures need. */
  fill?: boolean;
}) {
  const titled = groups.some(({ title }) => title !== undefined);
  const extra = tiles ? TILE : 0;
  const { rows, height } = packEvenly({
    groups: groups.map(({ pictures }) =>
      pictures.map(({ formFactor, shot }) => ({
        ...itemOf(formFactor, review.shell, extra),
        least: shot.state.length * 8,
      })),
    ),
    room,
    gap: GAP,
    groupGap,
    rowGap: 28,
    rowExtra: (titled ? TITLE : 0) + CAPTION + extra,
    most: Math.min(
      ...groups.flatMap(({ pictures }) =>
        pictures.map(({ formFactor }) => tallestOf(formFactor, review.shell)),
      ),
    ),
    least,
  });
  return (
    <div
      className={styles.rows}
      style={{ minHeight: fill ? room.height : undefined }}
    >
      {rows.map((row) => (
        <div key={row.join()} className={styles.row} style={{ gap: groupGap }}>
          {row.map((index) => {
            const group = groups[index];
            if (group === undefined) return null;
            return (
              <section key={group.key} className={styles.group}>
                {titled ? (
                  <h3 style={{ height: TITLE }}>{group.title}</h3>
                ) : null}
                <div className={styles.cards} style={{ gap: GAP }}>
                  {group.pictures.map((picture) => (
                    <div
                      key={picture.key}
                      className={tiles ? styles.tile : styles.card}
                    >
                      <Device
                        picture={picture}
                        review={review}
                        box={{ width: room.width, height }}
                      />
                      <Caption>{picture.shot.state}</Caption>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ))}
    </div>
  );
}
