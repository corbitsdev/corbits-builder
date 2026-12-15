import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "@corbits/react-ui";
import { ComposerBridgeContext } from "./composer-bridge.tsx";
import styles from "./screen-actions.module.css";
import { text } from "./text.ts";

/**
 * A question's one row of actions: the view's main action first, then its others, then Cancel, with
 * a quiet note beneath. Cancel, and why the last answer was not sent, come from the host through
 * `ScreenRow`, so every screen withdraws its question and says it failed the same way, inside its
 * own card, without each view wiring it. A view whose own button already says no leaves Cancel out. For a screen that declares a decision, the host's
 * `ScreenDecision` puts its accept control here too, so every such screen is accepted the same way.
 * While an answer is on its way the host makes the whole screen inert, so no control here disables
 * itself.
 */

export type ScreenRow = {
  /** Withdraws the question; null where the host offers its own way out, such as typing in the prompt box. */
  cancel: { label: string; onCancel: () => void } | null;
  /** On the page, back to the conversation with the question still open and its draft kept. */
  back: { label: string; onBack: () => void } | null;
  /** Why the last answer was not sent, one sentence above the buttons that send it again. */
  fault: ReactNode;
};

/** A screen's decision as the host answers it: accept, or send back what is pending. */
export type DecisionControls = {
  /** What accepting is called, such as "Approve". */
  accept: string;
  /** Accepts; null while the screen cannot be accepted yet. */
  onAccept: (() => void) | null;
  /** Why the screen cannot be accepted yet, if it says. */
  unavailable: string | undefined;
  /** The items the screen would send back, such as "2 comments"; null while there are none. */
  pending: string | null;
  /** The prompt box holds words, which send it back. */
  drafted: boolean;
};

/** Where the confirmation stands: closed, open, or closed again by keep reviewing. */
export type Asking = "closed" | "open" | "kept";

/** What the host puts around a screen so its row of actions can withdraw it and say it failed. */
export const ScreenRow = createContext<ScreenRow | null>(null);

/** What the host puts around a screen that declares a decision. */
export const ScreenDecision = createContext<DecisionControls | null>(null);

export const decisionText = text.screenActions;

/** What a press does: whether it accepts, and where the confirmation stands after it. */
export function pressed(
  press: "accept" | "confirm" | "keep",
  pending: boolean,
): { accepts: boolean; asking: Asking } {
  if (press === "keep") return { accepts: false, asking: "kept" };
  if (press === "accept" && pending) return { accepts: false, asking: "open" };
  return { accepts: true, asking: "closed" };
}

/** Whether anything would be lost by accepting now. */
export const isPending = (decision: DecisionControls) =>
  decision.pending !== null || decision.drafted;

function ConfirmButtons({
  decision,
  keepRef,
  onPress,
}: {
  decision: DecisionControls;
  keepRef: RefObject<HTMLButtonElement | null>;
  onPress: (what: "accept" | "confirm" | "keep") => void;
}) {
  const question =
    decision.pending === null
      ? decisionText.unsent(decision.accept)
      : decisionText.discard(decision.accept, decision.pending);
  return (
    <div
      key="confirm"
      className={styles.buttons}
      role="group"
      aria-label={question}
      data-slot="screen-confirm"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        // Marked as used, so the room behind the screen stays open.
        event.preventDefault();
        onPress("keep");
      }}
    >
      <span className={styles.ask}>{question}</span>
      <Button
        type="button"
        size="sm"
        disabled={decision.onAccept === null}
        onClick={() => onPress("confirm")}
      >
        {decision.accept}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        ref={keepRef}
        onClick={() => onPress("keep")}
      >
        {decisionText.keep}
      </Button>
    </div>
  );
}

function ActionButtons({
  row,
  decision,
  pending,
  declines,
  acceptRef,
  onPress,
  children,
}: {
  row: ScreenRow | null;
  decision: DecisionControls | null;
  pending: boolean;
  declines: boolean;
  acceptRef: RefObject<HTMLButtonElement | null>;
  onPress: (what: "accept" | "confirm" | "keep") => void;
  children: ReactNode;
}) {
  return (
    <div key="row" className={styles.buttons} data-slot="screen-buttons">
      {children}
      {decision === null ? null : (
        <Button
          type="button"
          size="sm"
          variant={pending ? "outline" : "primary"}
          disabled={decision.onAccept === null}
          ref={acceptRef}
          onClick={() => onPress("accept")}
        >
          {decision.accept}
        </Button>
      )}
      {row?.back ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={row.back.onBack}
        >
          {row.back.label}
        </Button>
      ) : null}
      {row?.cancel && !declines ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={row.cancel.onCancel}
        >
          {row.cancel.label}
        </Button>
      ) : null}
    </div>
  );
}

export function ScreenActions({
  note,
  declines = false,
  children,
}: {
  /** A quiet line beneath the buttons, such as why the main one is disabled. */
  note?: ReactNode;
  /** One of the view's own buttons already says no, so Cancel is left out. */
  declines?: boolean;
  /** The view's own small buttons, its main action first. */
  children?: ReactNode;
}) {
  const row = useContext(ScreenRow);
  const decision = useContext(ScreenDecision);
  const slot = useContext(ComposerBridgeContext)?.renderActions ?? null;
  const place = (buttons: ReactNode) =>
    slot === null ? buttons : slot(buttons);
  const pending = decision !== null && isPending(decision);
  const [asking, setAsking] = useState<Asking>("closed");
  const [wasPending, setWasPending] = useState(pending);
  // Once nothing is pending there is nothing to lose, so reset confirmation state cleanly.
  if (wasPending !== pending) {
    setWasPending(pending);
    if (!pending && asking !== "closed") setAsking("closed");
  }
  const press = (what: "accept" | "confirm" | "keep") => {
    const next = pressed(what, pending);
    setAsking(next.asking);
    if (next.accepts) decision?.onAccept?.();
  };
  const shownNote = decision?.unavailable ?? note;
  // The row's buttons trade places as the confirmation opens and closes, so focus goes where the
  // person's next press is safe: keep reviewing, then back to accept.
  const keep = useRef<HTMLButtonElement>(null);
  const accept = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking === "open") keep.current?.focus();
    if (asking === "kept") accept.current?.focus();
  }, [asking]);
  if (decision !== null && asking === "open")
    return (
      <div className={styles.actions} data-slot="screen-actions">
        {row?.fault}
        {place(
          <ConfirmButtons decision={decision} keepRef={keep} onPress={press} />,
        )}
      </div>
    );
  return (
    <div className={styles.actions} data-slot="screen-actions">
      {row?.fault}
      {place(
        <ActionButtons
          row={row}
          decision={decision}
          pending={pending}
          declines={declines}
          acceptRef={accept}
          onPress={press}
        >
          {children}
        </ActionButtons>,
      )}
      {shownNote === undefined || shownNote === null ? null : (
        <div className={styles.note}>{shownNote}</div>
      )}
    </div>
  );
}
