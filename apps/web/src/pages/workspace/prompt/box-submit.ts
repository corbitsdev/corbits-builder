export type SendTo = {
  /** Files are attached. They go out with a message, so nothing before it takes the words. */
  files: boolean;
  /** Sends the comment drafts, with any words typed; null while none can go now. */
  comments: ((words?: string) => void) | null;
  /**
   * A screen in the box, which sends the words with what is picked in it; whether it took them.
   * It takes Send with nothing typed only when it sends something alone: a label of its own for
   * Send, or a pick shown as a chip.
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

export function composerAction(box: ComposerBox): ComposerAction {
  const sendIsNamed =
    (box.commentsReady || box.screenAlone) && box.label !== null;
  const showCardActions = !box.needsProvider && !sendIsNamed && !box.typed;
  return {
    showCardActions,
    stops: showCardActions && box.working && box.stoppable && !box.screenAlone,
  };
}

export function submit(text: string, to: SendTo): Sent {
  const words = text.trim();
  if (!to.files) {
    if (to.comments !== null && words === "") {
      to.comments();
      return "comments";
    }
    if (
      to.screen !== undefined &&
      (words !== "" || to.screen.alone) &&
      to.screen.take(words)
    )
      return "screen";
    if (to.comments !== null) {
      to.comments(words);
      return "comments";
    }
  }
  to.message();
  return "message";
}
