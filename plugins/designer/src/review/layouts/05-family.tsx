import { fitInside } from "./fit.ts";
import { footprint } from "./footprint.ts";
import { picturesOf, type FormFactor, type Picture } from "./products.tsx";
import {
  Approval,
  Device,
  FormFactorName,
  Room,
  type Review,
} from "./room.tsx";
import styles from "./layouts.module.css";

const APART = 56;
const GAP = 24;
const THUMB = 116;

/**
 * How tall each form factor stands beside the others: its true size, until the smallest would be
 * under a third of the tallest. Then all are eased by one power, which keeps their order.
 */
function standing(formFactors: readonly FormFactor[], shell: boolean) {
  const tall = formFactors.map(({ height }) => height);
  const spread = Math.max(...tall) / Math.min(...tall);
  const power = spread <= 3.5 ? 1 : Math.log(3) / Math.log(spread);
  return formFactors.map((own) => {
    const outer = footprint(own.shell, own, shell);
    const scale = own.height ** power / own.height;
    return { own, width: outer.width * scale, height: outer.height * scale };
  });
}

/** A form factor's screens, each screen's own look before its other states. */
const byScreen = (own: FormFactor): readonly Picture[] => {
  const every = picturesOf(own);
  const first = every.filter(({ screen, shot }) => screen.states[0] === shot);
  return [...first, ...every.filter((one) => !first.includes(one))];
};

/** The whole product standing together, small beside large, then each form factor's screens. */
export function Family({ review }: { review: Review }) {
  const { formFactors } = review.product;
  return (
    <Room review={review}>
      {(room) => {
        const shelves = formFactors.length > 3 ? 2 : 1;
        const most = Math.max(
          260,
          room.height - (shelves === 1 ? THUMB + 64 + 16 : 260) - 56,
        );
        const wide = room.width - 64;
        const members = standing(formFactors, review.shell);
        const highest = Math.max(...members.map(({ height }) => height));
        // How many of each form factor's screens stand here: more, while there is floor left for them.
        const shown = members.map(() => 1);
        const taken = (scale: number) =>
          members.reduce(
            (sum, { width }, index) =>
              sum +
              width * scale * (shown[index] ?? 1) +
              GAP * ((shown[index] ?? 1) - 1),
            APART * (members.length - 1),
          );
        const upright = most / highest;
        for (let more = true; more;) {
          more = false;
          for (const [index, { own }] of members.entries()) {
            const count = shown[index] ?? 1;
            if (count >= Math.min(3, byScreen(own).length)) continue;
            shown[index] = count + 1;
            if (taken(upright) <= wide) more = true;
            else shown[index] = count;
          }
        }
        const gaps = taken(0);
        const scale = Math.min(upright, (wide - gaps) / (taken(1) - gaps));
        return (
          <div className={styles.family} style={{ minHeight: room.height }}>
            <section
              className={styles.stage}
              style={{ minHeight: highest * scale + 56, gap: APART }}
            >
              {members.map(({ own, width, height }, index) => (
                <div key={own.id} style={{ gap: GAP }}>
                  {byScreen(own)
                    .slice(0, shown[index])
                    .map((picture) => (
                      <Device
                        key={picture.key}
                        picture={picture}
                        review={review}
                        box={{ width: width * scale, height: height * scale }}
                      />
                    ))}
                </div>
              ))}
            </section>
            <div className={styles.members}>
              {formFactors.map((own) => {
                const pictures = picturesOf(own);
                const each =
                  (room.width - 24 - 12 * (pictures.length - 1)) /
                  pictures.length;
                return (
                  <section
                    key={own.id}
                    className={styles.panel}
                    style={{
                      flexGrow:
                        pictures.length * Math.sqrt(own.width / own.height),
                    }}
                  >
                    <header className={styles.memberHead}>
                      <FormFactorName of={own} />
                      <Approval review={review} of={own} />
                    </header>
                    <div className={styles.memberRow}>
                      {pictures.map((picture) => (
                        <Device
                          key={picture.key}
                          picture={picture}
                          review={review}
                          shell={false}
                          box={fitInside(own, {
                            width: Math.min(each, shelves === 1 ? 190 : 118),
                            height: THUMB,
                          })}
                        />
                      ))}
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
