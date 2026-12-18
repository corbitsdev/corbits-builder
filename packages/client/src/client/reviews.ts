import { tenantPath, type ClientDeps, type ProductApiClient } from "./shared";

export function buildReviewsMethods(
  deps: ClientDeps,
): Pick<ProductApiClient, "toolApprovals" | "decideToolApproval"> {
  const { request } = deps;
  return {
    toolApprovals(tenantId, signal) {
      return request(`${tenantPath(tenantId)}/approvals`, signal);
    },
    decideToolApproval(
      tenantId,
      approvalId,
      decision,
      scope = "once",
      message,
      signal,
    ) {
      return request(
        `${tenantPath(tenantId)}/approvals/${encodeURIComponent(approvalId)}/${decision}`,
        signal,
        message === undefined ? { scope } : { scope, message },
      );
    },
  };
}
