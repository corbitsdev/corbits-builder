import { useState } from "react";
import { Button } from "@corbits/react-ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { EvenPictures } from "./pictures.tsx";
import { shotsOf } from "./products.tsx";
import { countOf, FormFactorTitle, Room, type Review } from "./room.tsx";
import styles from "./layouts.module.css";

/** Today's review, one form factor after another, with its cards sized to fill the page. */
export function EvenGrid({ review }: { review: Review }) {
  const { formFactors } = review.product;
  const [at, setAt] = useState(0);
  const index = Math.min(at, formFactors.length - 1);
  const own = formFactors[index];
  if (own === undefined) return null;
  return (
    <Room
      review={review}
      approving={own}
      intro={`Every screen of the ${own.name} design. Click one to enlarge it, ask for changes, or approve.`}
      middle={
        formFactors.length === 1 ? (
          <FormFactorTitle review={review} of={own} />
        ) : (
          <span className={styles.pager}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Previous design"
              disabled={index === 0}
              onClick={() => setAt(index - 1)}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </Button>
            <FormFactorTitle review={review} of={own} />
            <span className={styles.quiet}>
              {index + 1} of {formFactors.length}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Next design"
              disabled={index === formFactors.length - 1}
              onClick={() => setAt(index + 1)}
            >
              <ChevronRight size={16} aria-hidden="true" />
            </Button>
          </span>
        )
      }
    >
      {(room) => (
        <EvenPictures
          tiles
          review={review}
          room={room}
          least={room.height * (own.width < own.height ? 0.5 : 0.3)}
          groups={own.screens.map((screen) => ({
            key: screen.name,
            title: (
              <>
                {screen.name}{" "}
                {screen.states.length > 1 ? (
                  <span className={styles.quiet}>
                    {countOf(screen.states.length)}
                  </span>
                ) : null}
              </>
            ),
            pictures: shotsOf(own, screen),
          }))}
        />
      )}
    </Room>
  );
}
