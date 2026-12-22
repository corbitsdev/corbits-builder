/**
 * What Cmd+Q does on macOS: Builder asks the first time, then does what the person chose, which is
 * to keep it running in the menu bar or to quit it.
 */
export const ON_QUIT = ["ask", "keep", "quit"] as const;

export type OnQuit = (typeof ON_QUIT)[number];

/** The channels the preload's bridge calls and the main process answers. */
export const ON_QUIT_CHANNEL = {
  get: "on-quit:get",
  set: "on-quit:set",
} as const;

export function isOnQuit(value: unknown): value is OnQuit {
  return ON_QUIT.some((choice) => choice === value);
}
