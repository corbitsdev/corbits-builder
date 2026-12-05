/**
 * A plain "yes" typed while exactly one approval card is open answers that card: it approves
 * after a short countdown the person can undo, and undoing sends the words as a message instead.
 */
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { wording } from "../../../config.ts";

const text = wording.approval.typedYes;
export const SECONDS = 5;
const AFFIRMATIONS = new Set(text.affirmations);

/** The whole message is one of the plain affirmations, ignoring case and punctuation. */
export function isAffirmation(message: string): boolean {
  const words = message
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
  return AFFIRMATIONS.has(words);
}

export type TypedYes = {
  readonly approvalId: string;
  readonly message: string;
  readonly endsAt: number;
};

/** Holds a typed yes against the one open approval until its countdown ends or it is undone. */
export function useTypedYes({
  pending,
  onApprove,
  onUndo,
  onDropped,
}: {
  /** The open approval cards, by id; undefined until the open decisions are read. */
  pending: readonly string[] | undefined;
  onApprove: (approvalId: string) => void;
  onUndo: (message: string) => void;
  /** The card was answered some other way during the countdown. */
  onDropped: (message: string) => void;
}) {
  const [held, setHeld] = useState<TypedYes | null>(null);
  const [dropped, setDropped] = useState<TypedYes | null>(null);
  const notifiedDrop = useRef<TypedYes | null>(null);
  const approve = useEffectEvent(onApprove);
  const undoHeld = useEffectEvent(onUndo);
  const dropHeld = useEffectEvent(onDropped);

  let open = false;
  if (held !== null && pending?.includes(held.approvalId) === true) {
    open = true;
  }
  if (held !== null && !open) {
    setHeld(null);
    setDropped(held);
  }
  let activeHeld: TypedYes | null = null;
  if (open) activeHeld = held;

  const undo = () => {
    if (activeHeld === null) return;
    setHeld(null);
    onUndo(activeHeld.message);
  };

  useEffect(() => {
    if (activeHeld === null) return;
    const timer = setTimeout(() => {
      setHeld(null);
      approve(activeHeld.approvalId);
    }, activeHeld.endsAt - Date.now());
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setHeld(null);
      undoHeld(activeHeld.message);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", onKey);
    };
  }, [activeHeld]);

  useEffect(() => {
    if (dropped === null || notifiedDrop.current === dropped) return;
    notifiedDrop.current = dropped;
    dropHeld(dropped.message);
  }, [dropped]);

  /** Holds the message when it answers the one open card; false means send it as usual. */
  const hold = (message: string): boolean => {
    if (pending === undefined) return false;
    const [only] = pending;
    if (
      activeHeld !== null ||
      pending.length !== 1 ||
      only === undefined ||
      !isAffirmation(message)
    )
      return false;
    setHeld({
      approvalId: only,
      message,
      endsAt: Date.now() + SECONDS * 1_000,
    });
    return true;
  };

  return { held: activeHeld, hold, undo };
}

/**
 * Sends a message while a coordinator approval card may be open. The parked coordinator wakes
 * only once the card is declined: `decline` sends the message as the decline's reason, so the
 * coordinator reads the person's words as their answer; without it the card is declined
 * first and the message follows.
 */
export async function deliverWithOpenApproval({
  openApprovalId,
  decide,
  deliver,
  decline,
}: {
  openApprovalId: string | undefined;
  decide: (decision: {
    approvalId: string;
    choice: "yes" | "always" | "no";
  }) => Promise<string | null>;
  deliver: () => Promise<boolean>;
  decline?: (approvalId: string) => Promise<boolean>;
}): Promise<boolean> {
  if (openApprovalId !== undefined && decline !== undefined)
    return decline(openApprovalId);
  if (openApprovalId !== undefined) {
    const fault = await decide({ approvalId: openApprovalId, choice: "no" });
    if (fault !== null) return false;
  }
  return deliver();
}

/**
 * Picks an approach while an approval card may be open: declines the open card with the choice
 * as the person's reason.
 */
export async function chooseApproachWithOpenApproval({
  openApprovalId,
  deliver,
  decline,
  notSent,
}: {
  openApprovalId: string | undefined;
  deliver: () => Promise<boolean>;
  decline: (approvalId: string) => Promise<boolean>;
  notSent: string;
}): Promise<string | null> {
  if (openApprovalId !== undefined)
    return (await decline(openApprovalId)) ? null : notSent;
  return (await deliver()) ? null : notSent;
}
