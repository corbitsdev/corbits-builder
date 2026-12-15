import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import type { DecidedApproval } from "@corbits-builder/schemas/artifact";
import { keys } from "../../../queries/keys.ts";
import { readDecidedApprovals } from "../../../api/activity.ts";
import { wording } from "../../../config.ts";
import { humanFault } from "../../../lib/human-fault.ts";
import type { DocumentApproval } from "../collaboration.ts";

function settledCard(record: DecidedApproval): DocumentApproval {
  const at = Date.parse(record.createdAt);
  const title = record.toolArguments["title"];
  return {
    approvalId: record.approvalId,
    ...(Number.isNaN(at) ? {} : { at }),
    ...(typeof title === "string" ? { title } : {}),
  };
}

export function useSettledApprovals(
  projectId: string,
): readonly DocumentApproval[] {
  const decided = useQuery({
    queryKey: keys.decidedApprovals.of(projectId),
    queryFn: ({ signal }) => readDecidedApprovals(projectId, signal),
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    if (decided.error !== null)
      toast.error(humanFault(decided.error, wording.approval.decidedNotRead), {
        id: `approvals-read:${projectId}`,
      });
  }, [decided.error, projectId]);
  return (decided.data?.approvals ?? []).map(settledCard);
}
