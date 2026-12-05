/**
 * Approvals no longer pending, as their native records settled them, so a
 * decided card keeps its place and outcome in the thread across reloads and
 * decisions made elsewhere. A decision made here shows at once, until the
 * record read afterwards confirms it.
 */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { DecidedApproval } from "@corbits-builder/schemas/artifact";
import { keys } from "../../../queries/keys.ts";
import { askOf } from "../../../api/ask.ts";
import { readDecidedApprovals } from "../../../api/activity.ts";
import { wording } from "../../../config.ts";
import { humanFault } from "../../../human-fault.ts";
import type {
  ApprovalOutcome,
  DocumentApproval,
  OpenApproval,
} from "../collaboration.ts";

function settledCard(
  record: DecidedApproval,
  decidedHere: DocumentApproval | undefined,
): DocumentApproval {
  const outcome: ApprovalOutcome = {
    status: record.status,
    ...(record.scope === null ? {} : { scope: record.scope }),
  };
  if (decidedHere !== undefined) return { ...decidedHere, outcome };
  const at = Date.parse(record.createdAt);
  return {
    approvalId: record.approvalId,
    ...(Number.isNaN(at) ? {} : { at }),
    ...askOf(record.toolName, record.toolArguments),
    outcome,
  };
}

export function useSettledApprovals(
  projectId: string,
  /** Undefined until the open decisions are read. */
  open: readonly OpenApproval[] | undefined,
): {
  settled: readonly DocumentApproval[];
  settle: (approval: OpenApproval, outcome: ApprovalOutcome) => void;
} {
  const queryClient = useQueryClient();
  const decided = useQuery({
    queryKey: keys.decidedApprovals.of(projectId),
    queryFn: ({ signal }) => readDecidedApprovals(projectId, signal),
    refetchOnWindowFocus: false,
  });
  const [decidedState, setDecidedState] = useState<{
    projectId: string;
    map: ReadonlyMap<string, DocumentApproval>;
  }>(() => ({ projectId, map: new Map() }));
  const decidedHere =
    decidedState.projectId === projectId
      ? decidedState.map
      : new Map<string, DocumentApproval>();

  // An ask that leaves the pending list was decided, here or elsewhere.
  const openKey = open?.map((approval) => approval.approvalId).join("\n");
  useEffect(() => {
    if (openKey === undefined) return;
    void queryClient.invalidateQueries({
      queryKey: keys.decidedApprovals.of(projectId),
    });
  }, [queryClient, projectId, openKey]);

  useEffect(() => {
    if (decided.error !== null)
      toast.error(humanFault(decided.error, wording.approval.decidedNotRead), {
        id: `approvals-read:${projectId}`,
      });
  }, [decided.error, projectId]);

  const records = decided.data?.approvals ?? [];
  const settled = [
    ...records.map((record) =>
      settledCard(record, decidedHere.get(record.approvalId)),
    ),
    ...[...decidedHere.values()].filter(
      (card) =>
        !records.some((record) => record.approvalId === card.approvalId),
    ),
  ];

  return {
    settled,
    settle: ({ tenantId: _tenantId, ...card }, outcome) => {
      setDecidedState((current) => {
        const base =
          current.projectId === projectId
            ? current.map
            : new Map<string, DocumentApproval>();
        return {
          projectId,
          map: new Map(base).set(card.approvalId, { ...card, outcome }),
        };
      });
      void queryClient.invalidateQueries({
        queryKey: keys.decidedApprovals.of(projectId),
      });
    },
  };
}
