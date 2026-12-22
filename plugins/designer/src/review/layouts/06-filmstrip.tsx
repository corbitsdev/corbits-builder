import { useState } from "react";
import { fitInside } from "./fit.ts";
import { picturesOf, shotsOf } from "./products.tsx";
import {
  Device,
  FormFactorTitle,
  Mark,
  ratioOf,
  Room,
  type Review,
} from "./room.tsx";
import styles from "./layouts.module.css";

const THUMB = 76;
const STRIP = THUMB + 48;

/** One picture large, its screen and states named beside it, all the others small in a strip under it. */
export function Filmstrip({ review }: { review: Review }) {
  const { formFactors } = review.product;
  const [key, setKey] = useState<string>();
  const every = formFactors.flatMap(picturesOf);
  const chosen = every.find((one) => one.key === key) ?? every[0];
  if (chosen === undefined) return null;
  const own = chosen.formFactor;
  const step = (by: number) => {
    const next = every[every.indexOf(chosen) + by];
    if (next !== undefined) setKey(next.key);
  };
  const states = shotsOf(own, chosen.screen);
  // The strip holds the form factor in view in full, and the others by their first picture.
  const crowded = every.length > 9;
  return (
    <Room review={review} approving={own}>
      {(room) => {
        const height = Math.max(420, room.height);
        const tall = ratioOf(own, review.shell) < 1.15;
        const stage = height - STRIP - 16;
        const facts = (
          <div className={styles.facts}>
            <h3>{chosen.screen.name}</h3>
            <FormFactorTitle review={review} of={own} />
          </div>
        );
        const picks = (
          <div className={styles.picks} role="radiogroup" aria-label="State">
            {(states.length > 1 ? states : []).map(({ key: id, shot }) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={id === chosen.key}
                onClick={() => setKey(id)}
              >
                {shot.state}
              </button>
            ))}
          </div>
        );
        return (
          <div
            className={styles.film}
            style={{ height }}
            onKeyDown={({ key: pressed }) => {
              if (pressed === "ArrowRight") step(1);
              if (pressed === "ArrowLeft") step(-1);
            }}
          >
            <div
              className={styles.panelStage}
              data-tall={tall || undefined}
              style={{ height: stage }}
            >
              {facts}
              <Device
                picture={chosen}
                review={review}
                box={
                  tall
                    ? { width: room.width * 0.5, height: stage - 40 }
                    : { width: room.width - 48, height: stage - 84 }
                }
              />
              {picks}
            </div>
            <div className={styles.strip} style={{ height: STRIP }}>
              {formFactors.map((one) => {
                const all = picturesOf(one);
                const shown = crowded && one !== own ? all.slice(0, 1) : all;
                return (
                  <section key={one.id}>
                    <h3>
                      {one.name}{" "}
                      <Mark done={review.approved.has(one.id)} bare />
                    </h3>
                    <div className={styles.filmRow}>
                      {shown.map((picture) => (
                        <Device
                          key={picture.key}
                          picture={picture}
                          review={review}
                          shell={false}
                          current={picture.key === chosen.key}
                          onPress={() => setKey(picture.key)}
                          box={fitInside(one, {
                            width: Math.min(
                              140,
                              (room.width * 0.52) / shown.length,
                            ),
                            height: THUMB,
                          })}
                        />
                      ))}
                      {shown.length < all.length ? (
                        <button
                          type="button"
                          className={styles.more}
                          aria-label={`Show all of ${one.name}`}
                          onClick={() => setKey(all[1]?.key)}
                        >
                          +{all.length - shown.length}
                        </button>
                      ) : null}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        );
      }}
    </Room>
  );
}
