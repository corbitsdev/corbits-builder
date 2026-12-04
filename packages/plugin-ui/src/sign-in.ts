/**
 * Follows a sign-in at a plugin's provider until it ends. The hub keeps every secret of a sign-in;
 * this side reads only its status.
 */
import type { PluginSignInState } from "@corbits-builder/schemas/settings";

const POLL_MS = 1_000;
// The hub keeps a sign-in open for fifteen minutes.
export const SIGN_IN_DEADLINE_MS = 15 * 60 * 1000;

/** How a followed sign-in ended; "late" when the deadline passed while it was still open. */
export type SignInEnd =
  | Exclude<PluginSignInState, { status: "pending" }>
  | { status: "late" };

/**
 * Reads the sign-in's status every second until it ends or `deadline` passes. The person signs in
 * on the provider's tab, so this runs while Builder's tab is in the background. Aborting `signal`
 * stops the polling and throws, as a cancelled call does.
 */
export async function followSignIn(
  status: () => Promise<PluginSignInState>,
  options: {
    deadline: number;
    signal: AbortSignal;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<SignInEnd> {
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (;;) {
    options.signal.throwIfAborted();
    const state = await status();
    if (state.status !== "pending") return state;
    if (now() >= options.deadline) return { status: "late" };
    await sleep(POLL_MS);
  }
}
