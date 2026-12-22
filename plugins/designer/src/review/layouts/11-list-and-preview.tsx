import { useState } from "react";
import { fitInside } from "./fit.ts";
import { picturesOf, shotsOf } from "./products.tsx";
import {
  Caption,
  countOf,
  Device,
  FormFactorName,
  Mark,
  ratioOf,
  Room,
  tallestOf,
  type Review,
} from "./room.tsx";
import styles from "./layouts.module.css";

const LIST = 224;
const GAP = 16;
const PAD = 24;
const SIDE = 0.34;

/** Every screen in a list; the one chosen large beside it, with its other states next to it. */
export function ListAndPreview({ review }: { review: Review }) {
  const { formFactors } = review.product;
  const [key, setKey] = useState<string>();
  const every = formFactors.flatMap(picturesOf);
  const chosen = every.find((one) => one.key === key) ?? every[0];
  if (chosen === undefined) return null;
  const own = chosen.formFactor;
  const others = shotsOf(own, chosen.screen).filter(
    (one) => one.key !== chosen.key,
  );
  return (
    <Room review={review} approving={own}>
      {(room) => {
        const height = Math.max(440, room.height);
        const panel = {
          width: room.width - LIST - GAP - 2 * PAD,
          height: height - 2 * PAD - 28,
        };
        const outer = { width: ratioOf(own, review.shell), height: 1 };
        const tallest = tallestOf(own, review.shell);
        const some = others.length > 0;
        // A tall screen has room at its side for its other states; a wide one has it underneath.
        const beside = outer.width < 1.15;
        const main = fitInside(outer, {
          width: beside && some ? panel.width * (1 - SIDE) : panel.width,
          height: Math.min(
            tallest,
            !beside && some ? panel.height * (1 - SIDE) - 20 : panel.height,
          ),
        });
        const each = beside
          ? {
              width: panel.width - main.width - 48,
              height:
                (panel.height - (others.length - 1) * 20) / others.length - 28,
            }
          : {
              width: (panel.width - (others.length - 1) * GAP) / others.length,
              height: panel.height - main.height - 28 - 44,
            };
        const side = {
          width: Math.min(each.width, main.width * 0.62),
          height: Math.min(each.height, main.height * 0.62),
        };
        return (
          <div className={styles.browse} style={{ height, gap: GAP }}>
            <nav style={{ width: LIST }}>
              {formFactors.map((one) => (
                <section key={one.id}>
                  <h3>
                    <FormFactorName of={one} />
                    <Mark done={review.approved.has(one.id)} />
                  </h3>
                  {one.screens.map((screen) => {
                    const [first] = shotsOf(one, screen);
                    if (first === undefined) return null;
                    const current = one === own && screen === chosen.screen;
                    return (
                      <button
                        key={screen.name}
                        type="button"
                        aria-current={current || undefined}
                        onClick={() => setKey(first.key)}
                      >
                        <span className={styles.thumb}>
                          <Device
                            still
                            picture={first}
                            review={review}
                            shell={false}
                            box={{ width: 36, height: 32 }}
                          />
                        </span>
                        <span>{screen.name}</span>
                        <span className={styles.quiet}>
                          {screen.states.length > 1
                            ? countOf(screen.states.length)
                            : null}
                        </span>
                      </button>
                    );
                  })}
                </section>
              ))}
            </nav>
            <div
              className={styles.preview}
              data-beside={beside || undefined}
              style={{ padding: PAD }}
            >
              <div className={styles.card}>
                <Device picture={chosen} review={review} box={main} />
                <Caption quiet={some ? chosen.shot.state : undefined}>
                  {chosen.screen.name}
                </Caption>
              </div>
              {some ? (
                <div className={styles.others}>
                  {others.map((picture) => (
                    <div key={picture.key} className={styles.card}>
                      <Device
                        picture={picture}
                        review={review}
                        box={side}
                        onPress={() => setKey(picture.key)}
                      />
                      <Caption>{picture.shot.state}</Caption>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        );
      }}
    </Room>
  );
}
