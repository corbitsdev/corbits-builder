import { useState } from "react";
import { fitInside, splitRows } from "./fit.ts";
import { picturesOf, shotsOf, titleOf, type Picture } from "./products.tsx";
import {
  Caption,
  countOf,
  Device,
  FormFactorIcon,
  FormFactorName,
  Mark,
  ratioOf,
  Room,
  type Review,
} from "./room.tsx";
import styles from "./layouts.module.css";

const GAP = 12;
const PAD = 16;
const FOOT = 32;
const MOST_TILES = 9;

/** One screen large, every other in a tile around it. The tiles fill the page whatever their shapes. */
export function Bento({ review }: { review: Review }) {
  const [key, setKey] = useState<string>();
  const { formFactors } = review.product;
  const every = formFactors.flatMap(picturesOf);
  // Too many states to give each a tile: a tile a screen, and the large one shows its states.
  const perScreen = every.length > MOST_TILES;
  const firsts = formFactors.flatMap((own) =>
    own.screens.flatMap((screen) => shotsOf(own, screen).slice(0, 1)),
  );
  const hero = every.find((one) => one.key === key) ?? every[0];
  if (hero === undefined) return null;
  const sameScreen = (one: Picture) =>
    one.formFactor === hero.formFactor && one.screen === hero.screen;
  const tiles = perScreen
    ? firsts.filter((one) => !sameScreen(one))
    : every.filter((one) => one !== hero);
  const states = perScreen ? shotsOf(hero.formFactor, hero.screen) : [];
  return (
    <Room review={review} approving={hero.formFactor}>
      {(room) => {
        const strip = states.length > 1 ? 92 : 0;
        const height = Math.max(460, room.height);
        const heroBox = {
          width: room.width * 0.58 - 2 * PAD,
          height: height - 2 * PAD - 40 - strip,
        };
        const fitted = fitInside(
          { width: ratioOf(hero.formFactor, review.shell), height: 1 },
          heroBox,
        );
        const heroWidth =
          tiles.length === 0
            ? room.width
            : Math.max(room.width * 0.28, fitted.width + 2 * PAD);
        const rest = room.width - heroWidth - GAP;
        const share = (one: Picture) =>
          Math.min(2, Math.max(0.75, ratioOf(one.formFactor, review.shell)));
        const total = (row: readonly Picture[]) =>
          row.reduce((sum, one) => sum + share(one), 0);
        const arrange = (count: number) => {
          const rows = splitRows(tiles, count, (row) => -total(row));
          // Each row as tall as its pictures want at the full width, then all stretched to fill.
          const wants = rows.map(
            (row) =>
              (rest - GAP * (row.length - 1)) /
                row.reduce(
                  (sum, one) => sum + ratioOf(one.formFactor, review.shell),
                  0,
                ) +
              FOOT +
              PAD,
          );
          const wanted = wants.reduce((sum, one) => sum + one, 0);
          const toShare = height - GAP * (count - 1);
          const tallOf = (index: number) =>
            Math.max(
              150,
              toShare * 0.2,
              (toShare * (wants[index] ?? 0)) / wanted,
            );
          const over = rows.reduce((sum, _, index) => sum + tallOf(index), 0);
          const talls = rows.map(
            (_, index) => (tallOf(index) * toShare) / over,
          );
          const boxOf = (
            row: readonly Picture[],
            one: Picture,
            tall: number,
          ) => ({
            width:
              ((rest - GAP * (row.length - 1)) * share(one)) / total(row) -
              2 * PAD,
            height: tall - 2 * PAD - FOOT,
          });
          // How much of the picture area each tile really uses, so the arrangement with the least air wins.
          const seen = rows.flatMap((row, index) =>
            row.map((one) => {
              const size = fitInside(
                { width: ratioOf(one.formFactor, review.shell), height: 1 },
                boxOf(row, one, talls[index] ?? 0),
              );
              return Math.sqrt(size.width * size.height);
            }),
          );
          return { rows, talls, boxOf, worth: seen.reduce((a, b) => a + b, 0) };
        };
        const best = [1, 2, 3, 4]
          .filter((count) => count <= Math.max(1, tiles.length))
          .map(arrange)
          .reduce((a, b) => (b.worth > a.worth ? b : a));
        return (
          <div className={styles.bento} style={{ height, gap: GAP }}>
            <section
              className={styles.panel}
              style={{ width: heroWidth, padding: PAD }}
            >
              <header className={styles.heroHead}>
                <FormFactorName of={hero.formFactor} />
                <span className={styles.quiet}>{titleOf(hero)}</span>
                <Mark done={review.approved.has(hero.formFactor.id)} />
              </header>
              <div className={styles.middleOf}>
                <Device
                  picture={hero}
                  review={review}
                  box={{ width: heroWidth - 2 * PAD, height: heroBox.height }}
                />
              </div>
              {strip === 0 ? null : (
                <div
                  className={styles.stateStrip}
                  style={{ height: strip - 12 }}
                >
                  {states.map((one) => (
                    <Device
                      key={one.key}
                      picture={one}
                      review={review}
                      shell={false}
                      current={one === hero || one.key === hero.key}
                      onPress={() => setKey(one.key)}
                      box={{ width: 130, height: strip - 20 }}
                    />
                  ))}
                </div>
              )}
            </section>
            {tiles.length === 0 ? null : (
              <div
                className={styles.bentoRows}
                style={{ width: rest, gap: GAP }}
              >
                {best.rows.map((row, index) => (
                  <div
                    key={row.map((one) => one.key).join()}
                    className={styles.bentoRow}
                    style={{ height: best.talls[index], gap: GAP }}
                  >
                    {row.map((one) => (
                      <button
                        key={one.key}
                        type="button"
                        className={styles.panelButton}
                        style={{
                          flex: `${String(share(one))} 1 0`,
                          padding: PAD,
                        }}
                        onClick={() => setKey(one.key)}
                      >
                        <span className={styles.middleOf}>
                          <Device
                            still
                            picture={one}
                            review={review}
                            box={best.boxOf(row, one, best.talls[index] ?? 0)}
                          />
                        </span>
                        <span className={styles.tileFoot}>
                          <FormFactorIcon of={one.formFactor} />
                          <Caption
                            quiet={
                              perScreen && one.screen.states.length > 1
                                ? countOf(one.screen.states.length)
                                : undefined
                            }
                          >
                            {perScreen ? one.screen.name : titleOf(one)}
                          </Caption>
                        </span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      }}
    </Room>
  );
}
