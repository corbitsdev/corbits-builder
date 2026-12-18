export type SendTo = {
  /** Files are attached. They go with what a screen sends or with a message, never with comments. */
  files: boolean;
  /** Sends the comment drafts, with any words typed; null while none can go now. */
  comments: ((words?: string) => void) | null;
  /**
   * A screen in the box, which sends the words with what is picked in it; whether it took them.
   * It takes Send with nothing typed or attached only when it sends something alone: a label of its
   * own for Send, or a pick shown as a chip.
   */
  screen: { take: (words: string) => boolean; alone: boolean } | undefined;
  /** Sends the words and files to the coordinator. */
  message: () => void;
};

export type Sent = "comments" | "screen" | "message";

export type ComposerBox = {
  needsProvider: boolean;
  typed: boolean;
  commentsReady: boolean;
  /** What Send names as its own, if anything. */
  label: string | null;
  working: boolean;
  stoppable: boolean;
  /** A screen in the box sends something with nothing typed. */
  screenAlone: boolean;
};

/**
 * What stands at the end of the typing row. Only the DOM knows whether a card has put its buttons
 * there, so Stop can stand with them: the stylesheet hides Send and Stop behind a card's buttons.
 */
export type ComposerAction = { showCardActions: boolean; stops: boolean };

/** What the box reads from the composer to tell what stands at the end of its typing row. */
export type ComposerDraft = {
  needsProvider: boolean;
  text: string;
  attachments: { files: { length: number } };
  sendLabel: string | null;
  comments?: number | undefined;
  onSendComments?: ((words?: string) => void) | undefined;
  commentsBlocked?: string | null | undefined;
  commentsSending?: boolean | undefined;
  working?: boolean | undefined;
  onStop?: (() => void) | undefined;
};

/** A screen's offer for Send, and whether it also shows a pick as a chip. */
export type ScreenOffer = { label: string | null; picked: boolean };

export function composerBoxOf(
  draft: ComposerDraft,
  offer: ScreenOffer | undefined,
): ComposerBox {
  const comments = draft.comments ?? 0;
  return {
    needsProvider: draft.needsProvider,
    typed: draft.text.trim() !== "" || draft.attachments.files.length > 0,
    commentsReady:
      comments > 0 &&
      draft.onSendComments !== undefined &&
      (draft.commentsBlocked ?? null) === null &&
      draft.commentsSending !== true,
    label: offer?.label ?? draft.sendLabel,
    working: draft.working === true,
    stoppable: draft.onStop !== undefined,
    screenAlone: offer !== undefined && (offer.label !== null || offer.picked),
  };
}

/**
 * Whether the approval card's own button is clickable in the box, so the reader may leave its
 * Approve to it. Typed words, files, comment drafts and a missing provider each leave the card's
 * button hidden or beside Send, so the reader keeps its Approve then.
 */
export function cardOwnsApproval(
  draft: ComposerDraft,
  offer: ScreenOffer | undefined,
): boolean {
  if ((draft.comments ?? 0) > 0) return false;
  return composerAction(composerBoxOf(draft, offer)).showCardActions;
}

export function composerAction(box: ComposerBox): ComposerAction {
  const sendIsNamed =
    (box.commentsReady || box.screenAlone) && box.label !== null;
  const showCardActions = !box.needsProvider && !sendIsNamed && !box.typed;
  return {
    showCardActions,
    stops: showCardActions && box.working && box.stoppable && !box.screenAlone,
  };
}

/** Offers typed words to the open screen without falling through to chat or comments. */
export function submitScreen(
  text: string,
  to: Pick<SendTo, "files" | "screen">,
): boolean {
  if (to.screen === undefined) return false;
  const words = text.trim();
  if (words === "" && !to.files && !to.screen.alone) return false;
  return to.screen.take(words);
}

/** Whether the box sends attached files straight to chat instead of replying to a question card. */
export function filesGoToChat(
  files: boolean,
  text: string,
  replyableQuestion: boolean,
): boolean {
  return files && !(replyableQuestion && text.trim() !== "");
}

export function submit(text: string, to: SendTo): Sent {
  const words = text.trim();
  const comments = to.files ? null : to.comments;
  if (comments !== null && words === "") {
    comments();
    return "comments";
  }
  if (submitScreen(text, to)) return "screen";
  if (comments !== null) {
    comments(words);
    return "comments";
  }
  to.message();
  return "message";
}
