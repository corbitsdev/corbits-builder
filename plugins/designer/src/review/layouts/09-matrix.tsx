import { EvenPictures } from "./pictures.tsx";
import { shotsOf, type DesignScreen, type FormFactor } from "./products.tsx";
import {
  Approval,
  FormFactorName,
  ratioOf,
  Room,
  type Review,
} from "./room.tsx";
import styles from "./layouts.module.css";

const STEP = 116;
const GAP = 16;
const PAD = 12;
const NARROWEST = 156;

/** What the person does down the side, form factors across: what a watch leaves out is a gap you can see. */
export function Matrix({ review }: { review: Review }) {
  const { formFactors } = review.product;
  const [only] = formFactors;
  if (only === undefined) return null;
  // One form factor has nothing to be set beside, so its screens take the columns.
  const alone = formFactors.length === 1;
  const columns: readonly {
    key: string;
    own: FormFactor;
    only?: DesignScreen;
  }[] = alone
    ? only.screens.map((screen) => ({
        key: screen.name,
        own: only,
        only: screen,
      }))
    : formFactors.map((own) => ({ key: own.id, own }));
  const steps = alone
    ? [only.name]
    : [
        ...new Set(
          formFactors.flatMap((own) => own.screens.map(({ step }) => step)),
        ),
      ];
  return (
    <Room review={review}>
      {(room) => {
        const label = alone ? 0 : STEP;
        const wide =
          room.width - label - GAP * (columns.length - (alone ? 1 : 0));
        const shares = columns.map(({ own }) => {
          const most = Math.max(
            ...own.screens.map(({ states }) => states.length),
          );
          return (
            Math.min(
              2.4,
              Math.max(0.8, ratioOf(own, review.shell) * Math.min(3, most)),
            ) ** 0.6
          );
        });
        const total = shares.reduce((sum, share) => sum + share, 0);
        // Never narrower than a name and its approval need; past that the table scrolls across.
        const widths = shares.map((share) =>
          Math.max(alone ? 0 : NARROWEST, (wide * share) / total),
        );
        const shown = Math.min(steps.length, 2);
        const tall = Math.max(210, (room.height - 52 - GAP * shown) / shown);
        return (
          <div className={styles.matrixRoom}>
            <div
              className={styles.matrix}
              style={{
                gap: GAP,
                gridTemplateColumns: `${alone ? "" : `${String(STEP)}px `}${widths.map((width) => `${String(width)}px`).join(" ")}`,
              }}
            >
              {alone ? null : <span />}
              {columns.map(({ key, own, only: screen }, index) => (
                <header key={key} data-tight={columns.length > 3 || undefined}>
                  {screen === undefined ? (
                    <FormFactorName of={own} />
                  ) : (
                    <b>{screen.name}</b>
                  )}
                  {alone && index > 0 ? null : (
                    <Approval review={review} of={own} />
                  )}
                </header>
              ))}
              {steps.map((step) => (
                <div key={step} className={styles.matrixRow}>
                  {alone ? null : <h3>{step}</h3>}
                  {columns.map(({ key, own, only: screen }, index) => {
                    const screens =
                      screen === undefined
                        ? own.screens.filter((one) => one.step === step)
                        : [screen];
                    return screens.length === 0 ? (
                      <p key={key} className={styles.gap}>
                        Not on {own.name}
                      </p>
                    ) : (
                      <div
                        key={key}
                        className={styles.cell}
                        style={{ height: tall }}
                      >
                        <EvenPictures
                          review={review}
                          least={0}
                          groupGap={GAP}
                          room={{
                            width: (widths[index] ?? 0) - 2 * PAD,
                            height: tall - 2 * PAD,
                          }}
                          groups={screens.flatMap((one) =>
                            shotsOf(own, one).map((picture) => ({
                              key: picture.key,
                              pictures: [picture],
                            })),
                          )}
                        />
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        );
      }}
    </Room>
  );
}
