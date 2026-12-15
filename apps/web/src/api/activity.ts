import { workspaceTenantId } from "./auth.ts";
import { apiRequest, projectPath } from "./transport.ts";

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
