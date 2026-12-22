import { splitRows } from "./fit.ts";
import { picturesOf, type FormFactor } from "./products.tsx";
import {
  Approval,
  Caption,
  Device,
  FormFactorName,
  ratioOf,
  Room,
  tallestOf,
  type Review,
} from "./room.tsx";
import styles from "./layouts.module.css";

const GAP = 16;
const PAD = 20;
const STATES = 144;
const HEAD = 48;
const LEAST = 74;

/** Each form factor where it is used, its main screen large in a scene, its other pictures in a row below. */
export function Environment({ review }: { review: Review }) {
  // Two to a row, narrow ones together, so each scene is about the shape of what stands in it.
  const inOrder = [...review.product.formFactors].sort(
    (a, b) => ratioOf(a, review.shell) - ratioOf(b, review.shell),
  );
  const share = (own: FormFactor) =>
    Math.min(1.7, Math.max(0.85, ratioOf(own, review.shell)));
  const rows = splitRows(inOrder, Math.ceil(inOrder.length / 2), (row) =>
    row.length > 2 ? -100 : -row.reduce((sum, own) => sum + share(own), 0),
  );
  return (
    <Room review={review}>
      {(room) => {
        const scene = Math.max(
          300,
          room.height - STATES - HEAD - (rows.length > 1 ? 28 : 0),
        );
        return (
          <div className={styles.scenes} style={{ gap: GAP }}>
            {rows.map((row) => {
              const total = row.reduce((sum, own) => sum + share(own), 0);
              return (
                <div
                  key={row.map(({ id }) => id).join()}
                  className={styles.sceneRow}
                  style={{ gap: GAP }}
                >
                  {row.map((own) => {
                    const width =
                      ((room.width - GAP * (row.length - 1)) * share(own)) /
                      total;
                    const [main, ...others] = picturesOf(own);
                    if (main === undefined) return null;
                    // As many as leave each its name in full; the rest are a number to press.
                    const fit = Math.floor(
                      (width - 2 * PAD + 12) / (LEAST + 12),
                    );
                    const shown =
                      others.length > fit ? others.slice(0, fit - 1) : others;
                    const each =
                      (width - 2 * PAD - 12 * (shown.length - 1)) /
                      Math.max(1, shown.length);
                    return (
                      <section
                        key={own.id}
                        className={styles.panel}
                        style={{ width }}
                      >
                        <header className={styles.sceneHead}>
                          <FormFactorName of={own} />
                          <Approval review={review} of={own} />
                        </header>
                        <div
                          className={styles.scene}
                          data-place={own.shell}
                          data-on={review.shell || undefined}
                          style={{ height: scene }}
                        >
                          <Device
                            picture={main}
                            review={review}
                            box={{
                              width: width - 2 * PAD - 32,
                              height: Math.min(
                                scene - 40,
                                tallestOf(own, review.shell),
                              ),
                            }}
                          />
                        </div>
                        <div
                          className={styles.sceneStates}
                          style={{ height: STATES }}
                        >
                          {shown.map((picture) => (
                            <div key={picture.key} className={styles.card}>
                              <Device
                                picture={picture}
                                review={review}
                                shell={false}
                                box={{ width: each, height: STATES - 56 }}
                              />
                              <Caption>
                                {picture.shot.state === "Default"
                                  ? picture.screen.name
                                  : picture.shot.state}
                              </Caption>
                            </div>
                          ))}
                          {shown.length < others.length ? (
                            <button
                              type="button"
                              className={styles.more}
                              aria-label={`${String(others.length - shown.length)} more of ${own.name}`}
                              onClick={() => review.open(others[shown.length])}
                            >
                              +{others.length - shown.length}
                            </button>
                          ) : null}
                        </div>
                      </section>
                    );
                  })}
                </div>
              );
            })}
          </div>
        );
      }}
    </Room>
  );
}
