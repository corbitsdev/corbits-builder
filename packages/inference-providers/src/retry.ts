// Retries of one sample: transient failures wait out the binding's schedule, or the provider's
// `Retry-After` when longer, until the schedule or the time budget runs out.
import type { AttemptOutcome } from "./attempt.ts";
import type { ProviderBinding } from "./types.ts";

// A timed-out attempt already waited minutes, so only one is tried again.
const TIMEOUT_RETRIES = 1;

export type RetryPolicy = ProviderBinding["retry"];

/** The wait before the next attempt, or undefined when `outcome` is final. */
export function retryDelay(
  policy: RetryPolicy,
  outcome: AttemptOutcome,
  state: {
    readonly attempts: number;
    readonly timeouts: number;
    readonly elapsedMs: number;
  },
): number | undefined {
  const delay = policy.backoffMs[state.attempts - 1];
  if (delay === undefined) return undefined;
  if (outcome.kind === "timeout")
    return state.timeouts <= TIMEOUT_RETRIES ? delay : undefined;
  if (outcome.kind !== "failure" || outcome.error.retryable !== true)
    return undefined;
  if (state.elapsedMs > policy.budgetMs) return undefined;
  const after = outcome.error.retryAfterMs;
  if (after === undefined) return delay;
  if (after > policy.maxRetryAfterMs) return undefined;
  return Math.max(delay, after);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/** Runs `attempt` until it gives an outcome the policy does not retry. */
export async function withRetry(
  policy: RetryPolicy,
  signal: AbortSignal,
  attempt: () => Promise<AttemptOutcome>,
): Promise<AttemptOutcome> {
  const started = Date.now();
  let attempts = 0;
  let timeouts = 0;
  for (;;) {
    const outcome = await attempt();
    attempts += 1;
    if (outcome.kind === "timeout") timeouts += 1;
    const elapsedMs = Date.now() - started;
    const delay = retryDelay(policy, outcome, {
      attempts,
      timeouts,
      elapsedMs,
    });
    if (delay === undefined || signal.aborted) return outcome;
    await sleep(delay, signal);
    if (signal.aborted) return outcome;
  }
}
