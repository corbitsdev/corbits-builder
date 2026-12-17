import type {
  DebugBundleRequest,
  ProjectDiagnostics,
  WorkspaceDiagnostics,
} from "@corbits-builder/schemas/diagnostics";
import { workspaceTenantId } from "./auth.ts";
import {
  apiRequest,
  downloadArchive,
  projectPath,
  tenantPath,
} from "./transport.ts";

// The workspace's diagnostics, or one project's, which add its runs.
async function diagnosticsPath(projectId: string | undefined) {
  const tenantId = await workspaceTenantId();
  return `${projectId === undefined ? tenantPath(tenantId) : projectPath(tenantId, projectId)}/diagnostics`;
}

/** The server's diagnostics for the workspace, or for one project with its runs. */
export async function readDiagnostics(
  projectId: string | undefined,
  signal?: AbortSignal,
): Promise<WorkspaceDiagnostics | ProjectDiagnostics> {
  return apiRequest(await diagnosticsPath(projectId), signal);
}

/** The debug bundle as a zip: the report and snapshot, and in a project every run's log and its export. */
export async function downloadDebugBundle(
  projectId: string | undefined,
  request: DebugBundleRequest,
): Promise<{ filename: string; archive: Blob }> {
  return downloadArchive(
    `${await diagnosticsPath(projectId)}/bundle`,
    "debug-bundle.zip",
    undefined,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    },
  );
}
