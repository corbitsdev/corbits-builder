import type { DB } from "@intx/db";
import {
  liveWorkflowRunStatuses,
  workflowRun,
  workflowRunLaunchSpec,
} from "@intx/db/schema";
import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import { spawnedWorkflowStep } from "./spawn-role.ts";

export async function liveSpecialistRuns(
  db: DB["db"],
  tenantId: string,
  order?: "oldest-first",
) {
  const orderBy: SQL[] = [];
  if (order === "oldest-first") orderBy.push(asc(workflowRun.createdAt));
  const rows = await db
    .select({
      runId: workflowRun.id,
      address: workflowRun.address,
      bundle: workflowRunLaunchSpec.frozenApprovalBundle,
    })
    .from(workflowRun)
    .innerJoin(
      workflowRunLaunchSpec,
      eq(workflowRunLaunchSpec.anchorRunId, workflowRun.id),
    )
    .where(
      and(
        eq(workflowRun.tenantId, tenantId),
        inArray(workflowRun.status, [...liveWorkflowRunStatuses]),
      ),
    )
    .orderBy(...orderBy);

  return rows.flatMap((row) => {
    const step = spawnedWorkflowStep(row.bundle);
    if (step === undefined) return [];
    return [{ ...row, role: step.role.name, stepId: step.stepId }];
  });
}
