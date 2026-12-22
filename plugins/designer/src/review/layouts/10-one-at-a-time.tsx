import { useState } from "react";
import { Button } from "@corbits/react-ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { fitInside } from "./fit.ts";
import { picturesOf, titleOf, type Picture } from "./products.tsx";
import {
  Device,
  FormFactorTabs,
  ratioOf,
  Room,
  tallestOf,
  type Review,
} from "./room.tsx";
import styles from "./layouts.module.css";

const FOOT = 60;
const BESIDE = 0.78;
const GAP = 56;

/** One picture as large as fits, the ones before and after it waiting at the sides. */
export function OneAtATime({ review }: { review: Review }) {
  const { formFactors } = review.product;
  const [key, setKey] = useState<string>();
  const every = formFactors.flatMap(picturesOf);
  const at = Math.max(
    0,
    every.findIndex((one) => one.key === key),
  );
  const chosen = every[at];
  if (chosen === undefined) return null;
  const go = (picture: Picture | undefined) => {
    if (picture !== undefined) setKey(picture.key);
  };
  const own = chosen.formFactor;
  const around = (by: number) => every[(at + by + every.length) % every.length];
  return (
    <Room
      review={review}
      approving={own}
      middle={
        <FormFactorTabs
          review={review}
          choice={own}
          onChoose={(id) => go(every.find((one) => one.formFactor.id === id))}
        />
      }
    >
      {(room) => {
        const box = {
          width: Math.min(room.width - 150, room.width * 0.86),
          height: Math.max(360, room.height - FOOT) - 8,
        };
        const sizeOf = (picture: Picture, share: number) =>
          fitInside(
            { width: ratioOf(picture.formFactor, review.shell), height: 1 },
            {
              width: box.width * share,
              height:
                Math.min(
                  box.height,
                  tallestOf(picture.formFactor, review.shell),
                ) * share,
            },
          );
        const middle = sizeOf(chosen, 1);
        // Neighbours line up outwards from the middle until they are off the page. The line is a
        // ring, so neither side is empty at the first picture or the last.
        const line = (step: 1 | -1) => {
          const placed: { picture: Picture; from: number; width: number }[] =
            [];
          let from = middle.width / 2 + GAP;
          const half = Math.floor((every.length - (step === 1 ? 0 : 1)) / 2);
          for (
            let away = 1;
            from < room.width / 2 + 40 && away <= half;
            away += 1
          ) {
            const picture = around(step * away);
            if (picture === undefined) break;
            const { width } = sizeOf(picture, BESIDE);
            placed.push({
              picture,
              from: step === 1 ? from : -from - width,
              width,
            });
            from += width + GAP;
          }
          return placed;
        };
        return (
          <div className={styles.turn}>
            <div
              className={styles.turnStage}
              style={{ height: box.height + 8 }}
            >
              {[...line(-1), ...line(1)].map(({ picture, from, width }) => (
                <div
                  key={picture.key}
                  className={styles.beside}
                  style={{ left: `calc(50% + ${String(from)}px)`, width }}
                >
                  <Device
                    picture={picture}
                    review={review}
                    onPress={() => go(picture)}
                    box={{ width, height: box.height * BESIDE }}
                  />
                </div>
              ))}
              <Device picture={chosen} review={review} box={box} />
              {([-1, 1] as const).map((step) => (
                <Button
                  key={step}
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={styles.arrow}
                  data-side={step === 1 ? "end" : "start"}
                  disabled={every.length < 2}
                  aria-label={step === 1 ? "Next" : "Previous"}
                  onClick={() => go(around(step))}
                >
                  {step === 1 ? (
                    <ChevronRight size={18} aria-hidden="true" />
                  ) : (
                    <ChevronLeft size={18} aria-hidden="true" />
                  )}
                </Button>
              ))}
            </div>
            <footer style={{ height: FOOT }}>
              <span>
                {titleOf(chosen)}{" "}
                <span className={styles.quiet}>
                  {at + 1} of {every.length}
                </span>
              </span>
              <span className={styles.dots}>
                {formFactors.map((one) => (
                  <span key={one.id}>
                    {picturesOf(one).map((picture) => (
                      <button
                        key={picture.key}
                        type="button"
                        aria-label={`${one.name}: ${titleOf(picture)}`}
                        aria-current={picture.key === chosen.key || undefined}
                        onClick={() => go(picture)}
                      />
                    ))}
                  </span>
                ))}
              </span>
            </footer>
          </div>
        );
      }}
    </Room>
  );
}
