import { expect, test } from "bun:test";
import type { RunPage, RunRecord } from "@corbits-builder/run-control";
import { fakeRunControl } from "../runs/run-control.testing.ts";
import type { WorkspaceHost } from "../services.ts";
import { slotRelease } from "./slot-release.ts";

const record = (runId: string, status: RunRecord["status"]): RunRecord => ({
  runId,
  rootRunId: "c1",
  directorRef: "specialist/coder/coder",
  status,
  waiting: "working",
  labels: { workspace: "t1", project: "p1" },
  startedAt: "2026-12-14T10:00:00.000Z",
  head: 3,
});

test("a run's slot is closed when the run ends, as saved only when it completed", async () => {
  const pages = Promise.withResolvers<void>();
  const closed: [string, boolean][] = [];
  const host: WorkspaceHost = {
    open: async () => ({ directory: "/w", home: "/h" }),
    close: async (run, outcome) => {
      closed.push([run.runId, outcome.saved]);
    },
    directoryOf: () => "/w",
    remove: async () => {},
  };
  const slots = slotRelease(
    fakeRunControl({
      changes: (_actor, query) => ({
        async *[Symbol.asyncIterator](): AsyncIterator<RunPage> {
          await pages.promise;
          yield {
            runs: [
              record("done", "completed"),
              record("broken", "failed"),
              record("working", "running"),
              record("elsewhere", "completed"),
            ],
          };
          await new Promise((resolve) =>
            query.signal.addEventListener("abort", resolve, { once: true }),
          );
        },
      }),
    }),
    host,
    () => {},
  );
  for (const runId of ["done", "broken", "working"])
    await slots.workspaces.open({
      runId,
      projectId: "p1",
      role: "coder",
      slot: runId,
    });
  pages.resolve();
  await Bun.sleep(10);
  await slots.dispose();
  expect(closed.toSorted()).toEqual([
    ["broken", false],
    ["done", true],
  ]);
});

test("a run that ends while its slot is still opening has the slot closed once it opens", async () => {
  const opened = Promise.withResolvers<{ directory: string; home: string }>();
  const ended = Promise.withResolvers<void>();
  const closed: [string, boolean][] = [];
  const host: WorkspaceHost = {
    open: () => opened.promise,
    close: async (run, outcome) => {
      closed.push([run.runId, outcome.saved]);
    },
    directoryOf: () => "/w",
    remove: async () => {},
  };
  const slots = slotRelease(
    fakeRunControl({
      changes: (_actor, query) => ({
        async *[Symbol.asyncIterator](): AsyncIterator<RunPage> {
          await ended.promise;
          yield { runs: [record("stopped", "cancelled")] };
          await new Promise((resolve) =>
            query.signal.addEventListener("abort", resolve, { once: true }),
          );
        },
      }),
    }),
    host,
    () => {},
  );
  const opening = slots.workspaces.open({
    runId: "stopped",
    projectId: "p1",
    role: "coder",
    slot: "coder",
  });
  ended.resolve();
  await Bun.sleep(10);
  expect(closed).toEqual([]);
  opened.resolve({ directory: "/w", home: "/h" });
  await opening;
  await slots.dispose();
  expect(closed).toEqual([["stopped", false]]);
});
