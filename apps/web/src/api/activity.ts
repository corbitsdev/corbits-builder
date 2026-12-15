import type {
  ProjectActivity,
  RunSteps,
} from "@corbits-builder/schemas/activity";
import type { DecidedApprovalList } from "@corbits-builder/schemas/artifact";
import { apiRequest, projectPath, tenantPath } from "./transport.ts";
import { workspaceTenantId } from "./auth.ts";

export async function readProjectActivity(
  projectId: string,
  signal?: AbortSignal,
): Promise<ProjectActivity> {
  const tenantId = await workspaceTenantId();
  return apiRequest(`${projectPath(tenantId, projectId)}/activity`, signal);
}

export async function readDecidedApprovals(
  projectId: string,
  signal?: AbortSignal,
): Promise<DecidedApprovalList> {
  const tenantId = await workspaceTenantId();
  return apiRequest(`${projectPath(tenantId, projectId)}/approvals`, signal);
}

/** Every call a run made so far, from its saved conversation. */
export function readRunSteps(
  tenantId: string,
  runId: string,
  signal?: AbortSignal,
): Promise<RunSteps> {
  return apiRequest(
    `${tenantPath(tenantId)}/workflows/runs/${encodeURIComponent(runId)}/steps`,
    signal,
  );
}

export async function stopRun(
  projectId: string,
  runId: string,
): Promise<{ runId: string }> {
  const tenantId = await workspaceTenantId();
  return apiRequest(
    `${projectPath(tenantId, projectId)}/runs/${encodeURIComponent(runId)}/stop`,
    undefined,
    {},
    "POST",
  );
}
