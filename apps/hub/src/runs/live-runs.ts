import type {
  Actor,
  RunControl,
  RunEvent,
  RunRecord,
} from "@corbits-builder/run-control";
import { HOST_PRINCIPAL } from "../lib/actor.ts";

// Reads every run of the node, so it acts as the host with no scope: an empty scope reaches every
// run.
export const NODE_READER: Actor = { principal: HOST_PRINCIPAL, scope: {} };
const LIVE: ReadonlySet<RunRecord["status"]> = new Set(["pending", "running"]);

/**
 * Gives each run record of the node's change feed to `onRecord` until the signal aborts. A feed that
 * fails before then is reported to `failed` and ends.
 */
export async function watchRuns(
  runs: RunControl,
  signal: AbortSignal,
  onRecord: (record: RunRecord) => void,
  failed: (error: unknown) => void,
): Promise<void> {
  try {
    for await (const page of runs.changes(NODE_READER, { labels: {}, signal }))
      for (const record of page.runs) onRecord(record);
  } catch (error) {
    if (!signal.aborted) failed(error);
  }
}

export type LiveRunFollower = {
  /** Where one run's events go, made when its follow starts. */
  accept(record: RunRecord): Promise<(event: RunEvent) => void>;
  /** A run's follow, or the feed of runs when runId is absent, failed. */
  failed(error: unknown, runId?: string): void;
};

/**
 * Follows every live run of the node until it ends, once for all the followers. A run that started
 * after the follow did is read from its first event; one already under way from what it does next.
 * A follower whose `accept` or sink throws misses the rest of that run; the others still get it. `dispose` waits for
 * every follow to stop.
 */
export function followLiveRuns(
  runs: RunControl,
  followers: readonly LiveRunFollower[],
  now: () => number = Date.now,
): { dispose(): Promise<void> } {
  const since = now();
  const abort = new AbortController();
  const followed = new Map<string, Promise<void>>();
  const failed = (error: unknown, runId?: string) => {
    for (const follower of followers) follower.failed(error, runId);
  };

  async function follow(record: RunRecord): Promise<void> {
    const from = Date.parse(record.startedAt) >= since ? 1 : record.head + 1;
    try {
      const accepted = await Promise.allSettled(
        followers.map((follower) => follower.accept(record)),
      );
      const sinks = new Map<LiveRunFollower, (event: RunEvent) => void>();
      accepted.forEach((outcome, at) => {
        const follower = followers[at];
        if (follower === undefined) return;
        if (outcome.status === "fulfilled") sinks.set(follower, outcome.value);
        else follower.failed(outcome.reason, record.runId);
      });
      if (sinks.size === 0) return;
      for await (const event of runs.follow(NODE_READER, record.runId, {
        from,
        signal: abort.signal,
      })) {
        for (const [follower, sink] of sinks)
          try {
            sink(event);
          } catch (error) {
            sinks.delete(follower);
            follower.failed(error, record.runId);
          }
        if (event.kind === "ended" || sinks.size === 0) return;
      }
    } catch (error) {
      if (!abort.signal.aborted) failed(error, record.runId);
    } finally {
      followed.delete(record.runId);
    }
  }

  const watching = watchRuns(
    runs,
    abort.signal,
    (record) => {
      if (LIVE.has(record.status) && !followed.has(record.runId))
        followed.set(record.runId, follow(record));
    },
    failed,
  );

  return {
    async dispose() {
      abort.abort();
      await Promise.allSettled([watching, ...followed.values()]);
    },
  };
}
