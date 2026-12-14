import { queryOptions, useQueries } from "@tanstack/react-query";
import type { PartTool } from "@corbits/react-ui";
import type { RunStep } from "@corbits-builder/schemas/activity";
import { readRunSteps } from "../../../api/activity.ts";
import { keys } from "../../../queries/keys.ts";
import type { CallResult } from "./live-run.ts";

const savedPart = (step: RunStep): PartTool => ({
  kind: "tool-trace",
  toolCallId: step.callId,
  name: step.name,
  status: step.result === undefined ? "running" : "output-available",
  input: step.arguments,
});

/** What each saved call returned, by its call id. */
export function savedResults(
  steps: readonly RunStep[],
): Map<string, CallResult> {
  return new Map(
    steps.flatMap((step): [string, CallResult][] =>
      step.result === undefined ? [] : [[step.callId, step.result]],
    ),
  );
}

/**
 * A run's saved calls under the saved replies they led to, by each reply's time: a call stands
 * under the first reply saved with or after it. The saved conversation keeps only the replies' words,
 * so this is what lets the coordinator's replies keep their steps after a reload.
 */
export function savedTurnSteps(
  steps: readonly RunStep[],
  replies: readonly number[],
): Map<number, PartTool[]> {
  const sorted = replies.toSorted((left, right) => left - right);
  const byReply = new Map<number, PartTool[]>();
  for (const step of steps) {
    const reply = sorted.find((at) => at >= step.at);
    if (reply === undefined) continue;
    const same = byReply.get(reply);
    if (same === undefined) byReply.set(reply, [savedPart(step)]);
    else same.push(savedPart(step));
  }
  return byReply;
}

function runStepsQuery(tenantId: string, runId: string) {
  return queryOptions({
    queryKey: keys.runSteps(tenantId, runId),
    queryFn: ({ signal }) => readRunSteps(tenantId, runId, signal),
    refetchOnWindowFocus: false,
    // Arguments can carry whole files, so they are not kept across reloads.
    meta: { persist: false },
  });
}

const NO_STEPS: readonly RunStep[] = [];

/** The calls one run saved, and whether the first read of them is still under way. */
export function useSavedRunSteps(
  tenantId: string | undefined,
  runId: string | null,
): { pending: boolean; steps: readonly RunStep[] } {
  const named =
    tenantId === undefined || runId === null ? [] : [{ tenantId, runId }];
  const [read] = useQueries({
    queries: named.map((run) => runStepsQuery(run.tenantId, run.runId)),
  });
  return {
    pending: read?.isPending === true,
    steps: read?.data?.steps ?? NO_STEPS,
  };
}
