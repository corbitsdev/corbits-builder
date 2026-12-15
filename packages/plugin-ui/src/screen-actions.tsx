import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "@corbits/react-ui";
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

/**
 * A screen puts its value in the slot and puts undefined back when it leaves. The room draws one
 * screen at a time. React runs the cleanup of a leaving screen before the effects of the next one.
 * So a leaving screen never clears the value of the next one.
 */
export type PromptSlot<Value> = (value: Value | undefined) => void;

/**
 * Takes the words sent from the prompt box, which may be empty. Returns whether the screen took
 * them, or a promise of whether they went, so the box can hold them until then.
 */
export type PromptTake = (words: string) => boolean | Promise<boolean>;

/** A screen's claim on Send in the prompt box. */
export type PromptOffer = {
  take: PromptTake;
  /** Send's label with nothing typed, such as "Send feedback · 2 comments"; null when Send sends only words. */
  label: string | null;
};

type PromptOption = {
  id: string;
  label: string;
  /** An empty string shows no line. */
  description: string;
};

export type PromptAsk = {
  topic: string;
  question: string;
  options: readonly PromptOption[];
  chosen: string | undefined;
  disabled: boolean;
  /**
   * A press on the chosen option calls this again with the same id. The screen decides what that
   * means, such as clearing the pick.
   */
  onPick: (id: string) => void;
};

export type PromptToken = {
  label: string;
  disabled: boolean;
  onRemove: () => void;
};

/** Where the confirmation stands: closed, open, or closed again by keep reviewing. */
export type Asking = "closed" | "open" | "kept";

/** What the host puts around a screen so its row of actions can withdraw it and say it failed. */
export const ScreenRow = createContext<ScreenRow | null>(null);

/** What the host puts around a screen that declares a decision. */
export const ScreenDecision = createContext<DecisionControls | null>(null);

/**
 * Where the host draws a screen's buttons instead of under it, such as in the prompt box where
 * Send stands, so the box keeps one main action. Null draws them in place. React keeps them in the
 * screen's tree wherever they land, so the screen's keys and focus still reach them.
 */
export const ActionsSlot = createContext<
  ((buttons: ReactNode) => ReactNode) | null
>(null);

/**
 * Where the host takes what a screen in the prompt box says the box should invite, such as "Add
 * details for Concept B…" once an option is picked. Null where the screen is not in the box.
 */
export const PromptPlaceholder = createContext<PromptSlot<string> | null>(null);

/**
 * Where the host draws a screen's one forward action when the screen covers the page and the prompt
 * box stays beneath it, so the action stands where Send does instead of in a second row. Null
 * draws it in the screen's own row.
 */
export const PromptAction = createContext<
  ((action: ReactNode) => ReactNode) | null
>(null);

/**
 * Where the host hands a screen in the prompt box what the person sends from it, so words typed
 * after a pick go with the pick rather than replacing it. Null where the screen is not in the box.
 */
export const PromptSend = createContext<PromptSlot<PromptOffer> | null>(null);

/** Null where the screen is not over the page. */
export const PromptAsk = createContext<PromptSlot<PromptAsk> | null>(null);

/** Null where the screen is not over the page. */
export const PromptToken = createContext<PromptSlot<
  readonly PromptToken[]
> | null>(null);

/**
 * Lets a screen view temporarily lock its host decision button with a short status label (such as
 * "Unsaved changes") while local edits are pending. Null where no host decision frame wraps it.
 */
export const DecisionBlock = createContext<PromptSlot<string> | null>(null);

export const decisionText = text.screenActions;

/** Locks the host decision button with `reason` while defined, and restores it on clear or unmount. */
export function useDecisionBlock(reason: string | undefined) {
  const set = useContext(DecisionBlock);
  useEffect(() => {
    if (set === null || reason === undefined) return;
    set(reason);
    return () => set(undefined);
  }, [set, reason]);
}

/** Sets the prompt box's placeholder while this screen is in the box, and gives it back after. */
export function usePromptPlaceholder(placeholder: string | undefined) {
  const set = useContext(PromptPlaceholder);
  useEffect(() => {
    // A screen with no placeholder leaves the box to anything else in it that has one.
    if (set === null || placeholder === undefined) return;
    set(placeholder);
    return () => set(undefined);
  }, [set, placeholder]);
}

/** Takes what the prompt box sends while this screen is in it and `take` is given. */
export function usePromptSend(
  take: PromptTake | undefined,
  label: string | null = null,
) {
  const set = useContext(PromptSend);
  // The host keeps one taker for as long as the screen offers one; it reads the screen's latest.
  const latest = useRef(take);
  useLayoutEffect(() => {
    latest.current = take;
  });
  const offered = take !== undefined;
  useEffect(() => {
    if (set === null || !offered) return;
    set({ take: (words) => latest.current?.(words) ?? false, label });
    return () => set(undefined);
  }, [set, offered, label]);
}

export function usePromptAsk(ask: PromptAsk | undefined) {
  const set = useContext(PromptAsk);
  const latest = useRef(ask);
  useLayoutEffect(() => {
    latest.current = ask;
  });
  // A view builds a new question on each render, so only the drawn content shows a change. JSON
  // omits `onPick`, and the box calls the latest one of the view.
  const drawn = JSON.stringify(ask);
  useEffect(() => {
    const current = latest.current;
    if (set === null || current === undefined) return;
    const asked: PromptAsk = {
      ...current,
      onPick: (id) => latest.current?.onPick(id),
    };
    set(asked);
    return () => set(undefined);
  }, [set, drawn]);
}

export function usePromptToken(tokens: readonly PromptToken[]) {
  const set = useContext(PromptToken);
  const latest = useRef(tokens);
  useLayoutEffect(() => {
    latest.current = tokens;
  });
  // As with a question, only the drawn content shows a change. The box calls the latest
  // `onRemove` of the view.
  const drawn = JSON.stringify(tokens);
  useEffect(() => {
    const current = latest.current;
    if (set === null || current.length === 0) return;
    set(
      current.map((token, index) => ({
        ...token,
        onRemove: () => latest.current[index]?.onRemove(),
      })),
    );
    return () => set(undefined);
  }, [set, drawn]);
}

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
  const slot = useContext(ActionsSlot);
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
