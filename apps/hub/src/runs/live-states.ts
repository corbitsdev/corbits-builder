import type {
  Actor,
  OpenGate,
  RunControl,
  RunRecord,
} from "@corbits-builder/run-control";
import type { LiveRunStates } from "@corbits-builder/schemas/project-status";
import type { Database } from "../db/index.ts";
import { projectRecords } from "../projects/project-runs.ts";
import { gateRequest } from "./gates.ts";
import { rolesOfRuns } from "./run-roles.ts";

/**
 * Each live run of the project and what it waits on, from `RunRecord.waiting`, newest first.
 * A run with no role recorded is not one the hub started and is not listed.
 */
export async function liveRunStates(
  deps: { readonly db: Database; readonly runs: RunControl },
  actor: Actor,
  projectId: string,
): Promise<LiveRunStates> {
  // A run not yet taken by a worker has no start time and is the newest.
  const started = (record: RunRecord) => record.startedAt || "￿";
  const [found, gates] = await Promise.all([
    projectRecords(deps.runs, actor, projectId, true),
    deps.runs.gates(actor, { labels: { project: projectId } }),
  ]);
  const records = [...found.values()].toSorted((a, b) =>
    started(b).localeCompare(started(a)),
  );
  const roles = await rolesOfRuns(deps.db, records);
  const gatesOf = Map.groupBy(gates, (gate: OpenGate) => gate.runId);
  // A screen that re-runs its call waits on an approval gate, but the person is asked a question.
  const screensOnly = (runId: string) => {
    const own = gatesOf.get(runId) ?? [];
    return (
      own.length > 0 &&
      own.every((gate) => gateRequest(gate)?.kind === "screen")
    );
  };
  return {
    runs: records.flatMap((record) => {
      const role = roles.get(record.runId);
      if (role === undefined) return [];
      const state =
        record.waiting === "approval" && screensOnly(record.runId)
          ? "question"
          : record.waiting;
      return [{ runId: record.runId, role, state }];
    }),
  };
}
