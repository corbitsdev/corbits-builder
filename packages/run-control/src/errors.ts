import { HubError } from "@corbits-experimental/core-client";

/** The run does not exist, or lies outside the actor's scope; the two are not told apart. */
export class RunNotFound extends Error {}
/** The gate was already answered, or is gone. */
export class GateClosed extends Error {}

// Core answers a run outside the caller's scope as it answers one that never
// existed, and a deleted one is as gone to Builder.
export const RUN_GONE: ReadonlySet<string | undefined> = new Set([
  "no-such-run",
  "run-deleted",
]);

export function isHubRefusal(error: unknown, code: string): boolean {
  return error instanceof HubError && error.failure.code === code;
}

/** Whether Core refused because the run is not there for the caller. */
export function isRunGone(error: unknown): error is HubError {
  return error instanceof HubError && RUN_GONE.has(error.failure.code);
}

/** Core's refusal in Builder's words; anything else as it was thrown. */
export function translated(error: unknown): unknown {
  if (isRunGone(error)) {
    return new RunNotFound(error.message);
  }
  return error;
}

/** `operation` with Core's refusals translated. */
export async function refusing<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw translated(error);
  }
}
