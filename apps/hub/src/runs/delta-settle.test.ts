import { expect, test } from "bun:test";
import type { RunEvent, RunPage } from "@corbits-builder/run-control";
import { createDeltaBus, logSettling } from "./delta-bus.ts";
import { followLiveRuns } from "./live-runs.ts";
import { fakeRunControl } from "./run-control.testing.ts";

test("a call settled in the log leaves the bus though no one streams the run", async () => {
  const bus = createDeltaBus();
  const frame = (intentId: string) => ({
    runId: "r1",
    intentId,
    attempt: 0,
    ordinal: 0,
    deltas: [{ type: "text" as const, text: "hi" }],
  });
  bus.publish(frame("i1"));
  bus.publish(frame("i2"));
  const settled = Promise.withResolvers<void>();
  const settling = followLiveRuns(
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
                labels: {},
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
      follow: () => ({
        async *[Symbol.asyncIterator](): AsyncIterator<RunEvent> {
          yield {
            kind: "inference-settled",
            seq: 4,
            at: "2026-12-14T10:00:01.000Z",
            intentId: "i1",
            ok: true,
          };
          settled.resolve();
        },
      }),
    }),
    [logSettling(bus, () => {})],
  );
  await settled.promise;
  expect(bus.current("r1").map((partial) => partial.intentId)).toEqual(["i2"]);
  bus.publish(frame("i1"));
  expect(bus.current("r1").map((partial) => partial.intentId)).toEqual(["i2"]);
  await settling.dispose();
});
