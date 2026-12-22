/**
 * What Cmd+Q does on macOS: Builder asks the first time, then does what the person chose, which is
 * to keep it running in the menu bar or to quit it.
 */
const ON_QUIT = ["ask", "keep", "quit"] as const;

export type OnQuit = (typeof ON_QUIT)[number];

/** The channels the preload's bridge calls and the main process answers. */
export const ON_QUIT_CHANNEL = {
  get: "on-quit:get",
  set: "on-quit:set",
} as const;

export function isOnQuit(value: unknown): value is OnQuit {
  return ON_QUIT.some((choice) => choice === value);
}

/**
 * What Cmd+Q does now. Kept running, it closes the windows, and with none open it does nothing:
 * Quit stands beside it. Otherwise it quits, after asking the first time; with no window open
 * there is nothing to keep in view, so it quits as it did before there was a choice.
 */
export function cmdQ(
  choice: OnQuit,
  windows: number,
): "ask" | "close" | "quit" {
  if (choice === "keep") return "close";
  return choice === "quit" || windows === 0 ? "quit" : "ask";
}
