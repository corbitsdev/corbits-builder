/**
 * Where Send sends what is in the prompt box. The first destination that can take it does, in the
 * order below, so a pick in a screen or a comment beside the page is never lost to a plain message.
 */
export type SendTo = {
  /** Files are attached. They go out with a message, so nothing before it takes the words. */
  files: boolean;
  /** Sends the comment drafts, with any words typed; null while none can go now. */
  comments: ((words?: string) => void) | null;
  /** Answers a question the shell asked with the whole text; whether it took it. */
  shell: ((text: string) => boolean) | undefined;
  /**
   * A screen in the box, which sends the words with what is picked in it; whether it took them.
   * It takes Send with nothing typed only when it sends something alone: a label of its own for
   * Send, or a pick shown as a chip.
   */
  screen: { take: (words: string) => boolean; alone: boolean } | undefined;
  /** Sends the words and files to the coordinator. */
  message: () => void;
};

export type Sent = "comments" | "shell" | "screen" | "message";

/**
 * Whether Send stands as Stop: work that can be stopped runs, and Send has nothing of its own to
 * send, no words and no screen that sends something alone. Enter sends that alone too, so a click
 * and Enter do the same.
 */
export function stops(box: {
  working: boolean;
  stoppable: boolean;
  typed: boolean;
  screen: SendTo["screen"];
}): boolean {
  if (!box.working || !box.stoppable || box.typed) return false;
  return box.screen?.alone !== true;
}

export function submit(text: string, to: SendTo): Sent {
  const words = text.trim();
  if (!to.files) {
    if (to.comments !== null && words === "") {
      to.comments();
      return "comments";
    }
    if (to.shell?.(text) === true) return "shell";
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
