import { useState } from "react";
import { Button } from "@corbits/react-ui";
import { cuts, type Size } from "./fit.ts";
import { shotsOf, titleOf } from "./products.tsx";
import {
  Approval,
  Caption,
  countOf,
  Device,
  FormFactorName,
  ratioOf,
  Room,
  tallestOf,
  type Review,
} from "./room.tsx";
import styles from "./layouts.module.css";

const PEEK = 26;
const GAP = 28;
const APART = 56;
const ROW_GAP = 28;
const AROUND = 40 + 32;

type Wide = { most: number; ratio: number; across: number; fixed: number };
type StackRow = { row: readonly number[]; heights: readonly number[] };

/** Rows of form factors, each as tall as fills the width; of every way to cut them, the one whose smallest picture is largest. */
function arrange(groups: readonly Wide[], room: Size): readonly StackRow[] {
  let best: { rows: readonly StackRow[]; worth: number } | undefined;
  for (const cut of cuts(groups.map((_, index) => index))) {
    const own = cut.map((row) =>
      row.flatMap((index) => {
        const group = groups[index];
        return group === undefined ? [] : [group];
      }),
    );
    const cap =
      cut.length === 1
        ? room.height - AROUND
        : Math.max(240, room.height * 0.46);
    const rows = own.map((row) => {
      const fixed = row.reduce(
        (sum, one) => sum + one.fixed,
        APART * (row.length - 1),
      );
      // A form factor at its largest leaves its share of the width to the others.
      let height = 0;
      let open = row;
      for (let again = true; again && open.length > 0;) {
        const kept = row
          .filter((one) => !open.includes(one))
          .reduce((sum, one) => sum + one.most * one.ratio * one.across, 0);
        height = Math.min(
          cap,
          (room.width - fixed - kept) /
            open.reduce((sum, one) => sum + one.ratio * one.across, 0),
        );
        const still = open.filter((one) => one.most > height);
        again = still.length < open.length;
        open = still;
      }
      return row.map((one) => Math.min(one.most, height));
    });
    const total = (squeeze: number) =>
      rows.reduce(
        (sum, heights) => sum + Math.max(...heights) * squeeze + AROUND,
        ROW_GAP * (cut.length - 1),
      );
    const tall = rows.reduce((sum, heights) => sum + Math.max(...heights), 0);
    // Shrinks to fit the page when little is lost by it; otherwise it scrolls.
    const fits = (room.height - total(0)) / tall;
    const squeeze = fits >= 0.8 ? Math.min(1, fits) : 1;
    const sides = rows.flatMap((heights, at) =>
      heights.map(
        (height, place) =>
          height * squeeze * Math.sqrt(own[at]?.[place]?.ratio ?? 1),
      ),
    );
    const long = Math.max(1, total(squeeze) / room.height);
    const worth =
      (Math.min(...sides) +
        sides.reduce((sum, side) => sum + side, 0) / sides.length) /
      long ** 0.7;
    if (best === undefined || worth > best.worth)
      best = {
        worth,
        rows: cut.map((row, at) => ({
          row,
          heights: (rows[at] ?? []).map((height) => height * squeeze),
        })),
      };
  }
  return best?.rows ?? [];
}

/** One stack a screen, its other states peeking out behind. A click fans it out. */
export function Stacks({
  review,
  firstOpen,
}: {
  review: Review;
  firstOpen?: string;
}) {
  const [fanned, setFanned] = useState(firstOpen);
  const { formFactors } = review.product;
  return (
    <Room review={review}>
      {(room) => {
        const groups = formFactors.map((own) => ({
          own,
          stacks: own.screens.map((screen) => ({
            key: `${own.id}/${screen.name}`,
            screen,
            pictures: shotsOf(own, screen),
          })),
        }));
        const rows = arrange(
          groups.map(({ own, stacks }) => ({
            most: Math.min(
              tallestOf(own, review.shell),
              own.width < 300 ? room.height * 0.6 : Infinity,
            ),
            ratio: ratioOf(own, review.shell),
            ...stacks.reduce(
              (sum, { key, pictures }) => {
                const behind = pictures.length - 1;
                return key === fanned
                  ? {
                      across: sum.across + pictures.length,
                      fixed: sum.fixed + GAP * (behind + 1),
                    }
                  : {
                      across: sum.across + 1,
                      fixed: sum.fixed + GAP + PEEK * Math.min(2, behind),
                    };
              },
              { across: 0, fixed: -GAP },
            ),
          })),
          room,
        );
        return (
          <div className={styles.rows} style={{ minHeight: room.height }}>
            {rows.map(({ row, heights }) => (
              <div
                key={row.join()}
                className={styles.stackRow}
                style={{ gap: APART }}
              >
                {row.map((index, place) => {
                  const group = groups[index];
                  if (group === undefined) return null;
                  const { own, stacks } = group;
                  const box = {
                    width: room.width,
                    height: heights[place] ?? 0,
                  };
                  return (
                    <section key={own.id} className={styles.group}>
                      <header className={styles.stackHead}>
                        <FormFactorName of={own} />
                        <Approval review={review} of={own} />
                        {stacks.some(({ key }) => key === fanned) ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setFanned(undefined)}
                          >
                            Stack again
                          </Button>
                        ) : null}
                      </header>
                      <div className={styles.cards} style={{ gap: GAP }}>
                        {stacks.map(({ key, screen, pictures }) => (
                          <div key={key} className={styles.stack}>
                            {key === fanned ? (
                              <div
                                className={styles.cards}
                                style={{ gap: GAP }}
                              >
                                {pictures.map((picture) => (
                                  <div
                                    key={picture.key}
                                    className={styles.card}
                                  >
                                    <Device
                                      picture={picture}
                                      review={review}
                                      box={box}
                                    />
                                    <Caption>{titleOf(picture)}</Caption>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className={styles.pile}
                                  aria-label={`${screen.name}: ${countOf(pictures.length)}`}
                                  style={{
                                    paddingInlineEnd:
                                      PEEK * Math.min(2, pictures.length - 1),
                                  }}
                                  onClick={() =>
                                    pictures.length > 1
                                      ? setFanned(key)
                                      : review.open(pictures[0])
                                  }
                                >
                                  {pictures
                                    .slice(0, 3)
                                    .map((picture, depth) => (
                                      <span
                                        key={picture.key}
                                        data-depth={depth}
                                        style={{
                                          translate: `${String(depth * PEEK)}px 0`,
                                          scale: String(1 - depth * 0.07),
                                          zIndex: 3 - depth,
                                        }}
                                      >
                                        <Device
                                          still
                                          picture={picture}
                                          review={review}
                                          box={box}
                                        />
                                      </span>
                                    ))}
                                </button>
                                <Caption
                                  quiet={
                                    pictures.length > 1
                                      ? countOf(pictures.length)
                                      : undefined
                                  }
                                >
                                  {screen.name}
                                </Caption>
                              </>
                            )}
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
      }}
    </Room>
  );
}
