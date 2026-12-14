import { getLogger } from "@corbits-builder/log";
import type { RunRecord } from "@corbits-builder/run-control";
import { requestErrorMetadata } from "../request-error.ts";
import { projectOf, workspaceOf } from "../runs/labels.ts";
import type { LiveRunFollower } from "../runs/live-runs.ts";
import type { createRunExport } from "./run-export.ts";
import type { createRunSpans, RunContext } from "./run-spans.ts";

const log = getLogger(["corbits-builder", "telemetry"]);

/** A run's context: its tenant and project labels and the role it plays. */
export function runContext(
  record: RunRecord,
  role: string | undefined,
): RunContext {
  return {
    tenantId: workspaceOf(record),
    projectId: projectOf(record),
    ...(role === undefined || role === "" ? {} : { role }),
  };
}

/**
 * Exports the spans of each live run it follows. `follower` goes to the hub's one follow of live
 * runs; `shutdown` ends the spans still open, after that follow has stopped.
 */
export function createRunTracing(options: {
  runSpans: ReturnType<typeof createRunSpans>;
  runExport: NonNullable<ReturnType<typeof createRunExport>>;
  /** The role a run plays; undefined for a run the hub did not start. */
  roleOf(record: RunRecord): Promise<string | undefined>;
  now?: () => number;
}): { readonly follower: LiveRunFollower; shutdown(): void } {
  const { runSpans, runExport } = options;
  const now = options.now ?? Date.now;
  return {
    follower: {
      async accept(record) {
        const context = runContext(record, await options.roleOf(record));
        return (event) =>
          runExport.send(runSpans.accept(record.runId, context, event));
      },
      failed: (error, runId) =>
        runId === undefined
          ? log.error("Run trace feed failed", requestErrorMetadata(error))
          : log.error("Run trace failed", {
              runId,
              ...requestErrorMetadata(error),
            }),
    },
    shutdown() {
      runExport.send(runSpans.shutdown(now()));
    },
  };
}
