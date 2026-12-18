import { expect, test } from "bun:test";
import type { RunEvent, RunPage } from "@corbits-builder/run-control";
import { followLiveRuns, type LiveRunFollower } from "./live-runs.ts";
import { fakeRunControl } from "./run-control.testing.ts";

test("one follow of each live run feeds every follower, and a follower that fails misses only its own", async () => {
  const follows: string[] = [];
  const seen: string[] = [];
  const failed: string[] = [];
  const follower = (name: string, refuses = false): LiveRunFollower => ({
    accept: async ({ runId }) => {
      if (refuses) throw new Error("refused");
      return (event) => seen.push(`${name} ${runId} ${event.kind}`);
    },
    failed: (_error, runId) => failed.push(`${name} ${String(runId)}`),
  });
  const following = followLiveRuns(
    fakeRunControl({
      changes: (_actor, query) => ({
        async *[Symbol.asyncIterator](): AsyncIterator<RunPage> {
          yield {
            runs: [
              {
                runId: "r1",
                rootRunId: "r1",
                directorRef: "coordinator",
                status: "running",
                waiting: "working",
                labels: { workspace: "t1", project: "p1" },
                startedAt: "2026-12-14T10:00:00.000Z",
                head: 3,
              },
            ],
          };
          await new Promise((resolve) =>
            query.signal.addEventListener("abort", resolve, { once: true }),
          );
        },
      }),
      follow: (_actor, runId) => ({
        async *[Symbol.asyncIterator](): AsyncIterator<RunEvent> {
          follows.push(runId);
          yield {
            kind: "ended",
            seq: 4,
            at: "2026-12-14T10:00:01.000Z",
            status: "completed",
          };
        },
      }),
    }),
    [follower("settling"), follower("tracing", true), follower("other")],
  );
  await Bun.sleep(10);
  await following.dispose();
  expect(follows).toEqual(["r1"]);
  expect(seen).toEqual(["settling r1 ended", "other r1 ended"]);
  expect(failed).toEqual(["tracing r1"]);
});
