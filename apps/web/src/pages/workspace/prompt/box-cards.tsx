/**
 * The prompt box's cards for what waits on the person where nothing else draws one: a step held for
 * their go-ahead, and a plugin's screen waiting in the plugin space. Each heads the box with what it
 * asks; its one forward action stands where Send does.
 */
import { useContext } from "react";
import { Button } from "@corbits/react-ui";
import {
  ActionsSlot,
  usePromptPlaceholder,
} from "@corbits-builder/plugin-ui/screen-actions";
import { wording } from "../../../config.ts";
import styles from "./box-cards.module.css";

const text = wording.promptBox.waiting;

/** A step the person asked to be consulted on: Yes, go ahead stands where Send is. */
export function StepCard({
  title,
  busy,
  onGoAhead,
}: {
  title: string;
  /** The go-ahead is on its way, so the card holds until it lands. */
  busy: boolean;
  onGoAhead: () => void;
}) {
  const slot = useContext(ActionsSlot);
  usePromptPlaceholder(text.stepPlaceholder);
  const ask = text.step(title);
  const yes = (
    <div className={styles.answers} inert={busy}>
      <Button type="button" size="sm" onClick={onGoAhead}>
        {text.goAhead}
      </Button>
    </div>
  );
  return (
    <section
      className={styles.card}
      aria-label={ask}
      data-slot="box-card"
      data-kind="step"
    >
      <p className={styles.ask}>{ask}</p>
      <p className={styles.detail}>{text.stepDetail}</p>
      {slot === null ? yes : slot(yes)}
    </section>
  );
}

/**
 * A plugin's screen waiting in the plugin space: Open takes the person to it. The screen's own
 * forward action reaches the box from the space.
 */
export function ScreenCard({
  title,
  onOpen,
}: {
  title: string;
  /** Opens the space; absent while the screen is already in sight. */
  onOpen?: (() => void) | undefined;
}) {
  const ask = text.screen(title);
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
            {text.openScreen}
          </Button>
        )}
      </header>
    </section>
  );
}

/** A filed document the plan waits on the person to approve: only Approve, where Send is. */
export function DocumentCard({
  title,
  busy,
  onApprove,
}: {
  /** The document's title, as the button's tooltip. */
  title: string;
  /** The approval is on its way, so the button holds until it lands. */
  busy: boolean;
  onApprove: () => void;
}) {
  const slot = useContext(ActionsSlot);
  usePromptPlaceholder(text.stepPlaceholder);
  const approve = (
    <div className={styles.answers} inert={busy}>
      <Button type="button" size="sm" title={title} onClick={onApprove}>
        {text.approve}
      </Button>
    </div>
  );
  if (slot === null) return approve;
  return slot(approve);
}
