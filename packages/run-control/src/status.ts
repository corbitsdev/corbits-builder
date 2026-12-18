import { ENDED } from "./map.ts";
import type { RunStatus } from "./types.ts";

const ENDED_STATUSES: ReadonlySet<RunStatus> = new Set(Object.values(ENDED));

/** Whether a run in this status has ended, so it takes no more input. */
export const runEnded = (status: RunStatus): boolean =>
  ENDED_STATUSES.has(status);
