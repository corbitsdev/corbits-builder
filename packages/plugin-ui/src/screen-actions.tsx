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
  /** Why the last answer was not sent, one sentence above the buttons that send it again. */
  fault: ReactNode;
};

/** A screen's decision as the host answers it. */
export type DecisionControls = {
  /** What accepting is called, such as "Approve". */
  accept: string;
  /** Accepts; null while the screen cannot be accepted yet. */
  onAccept: (() => void) | null;
  /** Why the screen cannot be accepted yet, if it says. */
  unavailable: string | undefined;
  /** The prompt box holds words, which would be discarded by accepting. */
  drafted: boolean;
};

/** The prompt box's unsent words, for a screen whose own action sends them with its answer. */
export type ComposerWords = {
  typed: string;
  /** The box also holds files, which the host sends with whatever the screen answers. */
  attached: boolean;
  /** Empties the box, unless it no longer holds the words sent. */
  clear: (sent: string) => void;
};

/** Where the confirmation stands: closed, open, or closed again by keep reviewing. */
type Asking = "closed" | "open" | "kept";

/** What the host puts around a screen so its row of actions can withdraw it and say it failed. */
export const ScreenRow = createContext<ScreenRow | null>(null);

/** What the host puts around a screen that declares a decision. */
export const ScreenDecision = createContext<DecisionControls | null>(null);

export const ComposerWords = createContext<ComposerWords | null>(null);

const decisionText = text.screenActions;

/** What a press does: whether it accepts, and where the confirmation stands after it. */
function pressed(
  press: "accept" | "confirm" | "keep",
  pending: boolean,
): { accepts: boolean; asking: Asking } {
  if (press === "keep") return { accepts: false, asking: "kept" };
  if (press === "accept" && pending) return { accepts: false, asking: "open" };
  return { accepts: true, asking: "closed" };
}

function ConfirmButtons({
  decision,
  keepRef,
  onPress,
}: {
  decision: DecisionControls;
  keepRef: RefObject<HTMLButtonElement | null>;
  onPress: (what: "accept" | "confirm" | "keep") => void;
}) {
  const question = decisionText.unsent(decision.accept);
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

function hasRenderableNode(node: ReactNode): boolean {
  if (
    node === null ||
    node === undefined ||
    node === false ||
    node === true ||
    node === ""
  )
    return false;
  if (Array.isArray(node)) return node.some(hasRenderableNode);
  return true;
}

function hasActionButtons(
  row: ScreenRow | null,
  decision: DecisionControls | null,
  declines: boolean,
  children: ReactNode,
): boolean {
  return (
    hasRenderableNode(children) ||
    decision !== null ||
    Boolean(row?.cancel && !declines)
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
  if (!hasActionButtons(row, decision, declines, children)) return null;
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

function ScreenActionsBody({
  row,
  decision,
  pending,
  note,
  declines,
  children,
}: {
  row: ScreenRow | null;
  decision: DecisionControls | null;
  pending: boolean;
  note: ReactNode;
  declines: boolean;
  children: ReactNode;
}) {
  const slot = useContext(ComposerBridgeContext)?.renderActions ?? null;
  const place = (buttons: ReactNode) =>
    slot === null ? buttons : slot(buttons);
  const [asking, setAsking] = useState<Asking>("closed");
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
  const hasButtons = hasActionButtons(row, decision, declines, children);
  return (
    <div className={styles.actions} data-slot="screen-actions">
      {row?.fault}
      {hasButtons
        ? place(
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
          )
        : null}
      {shownNote === undefined || shownNote === null ? null : (
        <div className={styles.note}>{shownNote}</div>
      )}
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
  const pending = decision !== null && decision.drafted;
  // Reset confirmation state via key whenever pending clears or returns.
  return (
    <ScreenActionsBody
      key={pending ? "pending" : "clear"}
      row={row}
      decision={decision}
      pending={pending}
      note={note}
      declines={declines}
    >
      {children}
    </ScreenActionsBody>
  );
}
