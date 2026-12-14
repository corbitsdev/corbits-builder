import { Button } from "@corbits/react-ui";
import { wording } from "../../../config.ts";
import styles from "./box-cards.module.css";

export function ScreenCard({
  title,
  onOpen,
}: {
  title: string;
  /** Opens the space; absent while the screen is already in sight. */
  onOpen?: (() => void) | undefined;
}) {
  const ask = wording.promptBox.waiting.screen(title);
  return (
    <section
      className={styles.card}
      aria-label={ask}
      data-slot="box-card"
      data-kind="screen"
    >
      <header className={styles.head}>
        <p className={styles.ask}>{ask}</p>
        {onOpen === undefined ? null : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={styles.open}
            onClick={onOpen}
          >
            {wording.promptBox.waiting.openScreen}
          </Button>
        )}
      </header>
    </section>
  );
}
