import { expect, test } from "bun:test";
import type {
  RunEvent,
  RunPage,
  RunRecord,
} from "@corbits-builder/run-control";
import { followLiveRuns } from "../runs/live-runs.ts";
import { fakeRunControl } from "../runs/run-control.testing.ts";
import type { FinishedSpan, RunContext } from "./run-spans.ts";
import { createRunTracing, runContext } from "./run-tracing.ts";

const record = (overrides: Partial<RunRecord>): RunRecord => ({
  runId: "r1",
  rootRunId: "r1",
  directorRef: "specialist/writer/writer",
  status: "running",
  waiting: "working",
  labels: { workspace: "t1", project: "p1" },
  startedAt: "2026-12-14T10:00:00.000Z",
  head: 7,
  ...overrides,
});

test("a run's context is its labels and the role it plays", () => {
  expect(runContext(record({}), "writer")).toEqual({
    tenantId: "t1",
    projectId: "p1",
    role: "writer",
  });
  expect(runContext(record({}), undefined)).toEqual({
    tenantId: "t1",
    projectId: "p1",
  });
});

test("every live run is followed until it ends, a new run from its start and an older one from now", async () => {
  const started = Date.parse("2026-12-14T10:00:00.000Z");
  const followedFrom = new Map<string, number | undefined>();
  const accepted: { runId: string; context: RunContext; kind: string }[] = [];
  const tracing = createRunTracing({
    now: () => started,
    roleOf: async () => "writer",
    runSpans: {
      accept: (runId, context, event): FinishedSpan[] => {
        accepted.push({ runId, context, kind: event.kind });
        return [];
      },
      shutdown: (): FinishedSpan[] => [],
    },
    runExport: { send: () => {}, shutdown: async () => {} },
  });
  const following = followLiveRuns(
    fakeRunControl({
      changes: (_actor, query) => ({
        async *[Symbol.asyncIterator](): AsyncIterator<RunPage> {
          yield {
            runs: [
              record({ runId: "new" }),
              record({ runId: "old", startedAt: "2026-12-14T09:00:00.000Z" }),
              record({ runId: "done", status: "completed" }),
            ],
          };
          await new Promise((resolve) =>
            query.signal.addEventListener("abort", resolve, { once: true }),
          );
        },
      }),
      follow: (_actor, runId, options) => ({
        async *[Symbol.asyncIterator](): AsyncIterator<RunEvent> {
          followedFrom.set(runId, options.from);
          yield { kind: "rested", seq: 8, at: "2026-12-14T10:00:01.000Z" };
          yield {
            kind: "ended",
            seq: 9,
            at: "2026-12-14T10:00:02.000Z",
            status: "completed",
          };
          yield {
            kind: "timer",
            seq: 10,
            at: "2026-12-14T10:00:03.000Z",
            timerId: "never",
          };
        },
      }),
    }),
    [tracing.follower],
    () => started,
  );
  await Bun.sleep(10);
  await following.dispose();
  tracing.shutdown();
  expect(Object.fromEntries(followedFrom)).toEqual({ new: 1, old: 8 });
  expect(
    accepted
      .filter((entry) => entry.runId === "new")
      .map((entry) => entry.kind),
  ).toEqual(["rested", "ended"]);
  expect(accepted[0]?.context).toEqual({
    tenantId: "t1",
    projectId: "p1",
    role: "writer",
  });
});
