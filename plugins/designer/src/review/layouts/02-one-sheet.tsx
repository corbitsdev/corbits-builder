import { EvenPictures } from "./pictures.tsx";
import { shotsOf } from "./products.tsx";
import { Approval, FormFactorName, Room, type Review } from "./room.tsx";
import styles from "./layouts.module.css";

const RAIL = 168;
const PAD = 20;

/** Every form factor on one page, a band each: its name and approval at the side, its screens across the rest. */
export function OneSheet({ review }: { review: Review }) {
  const { formFactors } = review.product;
  return (
    <Room review={review}>
      {(room) => (
        <div className={styles.sheet} style={{ minHeight: room.height }}>
          {formFactors.map((own) => (
            <section key={own.id} className={styles.band}>
              <header style={{ width: RAIL }}>
                <h3>
                  <FormFactorName of={own} />
                </h3>
                <p className={styles.quiet}>
                  {own.width} × {own.height}
                </p>
                <Approval review={review} of={own} />
              </header>
              <EvenPictures
                review={review}
                least={120}
                fill={formFactors.length === 1}
                room={{
                  width: room.width - RAIL - 3 * PAD,
                  height:
                    formFactors.length === 1
                      ? room.height - 2 * PAD
                      : (room.height - 16) *
                          (own.height > own.width * 1.5 ? 0.56 : 0.44) -
                        2 * PAD,
                }}
                groups={own.screens.map((screen) => ({
                  key: screen.name,
                  title: screen.name,
                  pictures: shotsOf(own, screen),
                }))}
              />
            </section>
          ))}
        </div>
      )}
    </Room>
  );
}
