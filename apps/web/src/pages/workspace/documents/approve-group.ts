import { createElement, useRef, useState } from "react";
import { Check } from "lucide-react";
import { wording } from "../../../config.ts";
import type { PaneBarGroup } from "../pane-bar.tsx";

/**
 * The person's approval of the document they read, with no question asking for it: the version
 * approved and when, if any, and how to approve the version on show.
 */
export type DocumentApprovalControl = {
  approvedVersion: number | undefined;
  approvedAt: string | undefined;
  /** One approval covers every later version. */
  once: boolean;
  approve: (version: number) => Promise<void>;
};

export function useApproveGroup(
  approval: DocumentApprovalControl | undefined,
  viewing: number,
  newest: number,
): PaneBarGroup {
  const [approving, setApproving] = useState(false);
  const approvingRef = useRef(false);
  if (approval === undefined) return [];
  const words = wording.documentApproval;
  const { approvedVersion, approvedAt, once } = approval;
  if (approvedVersion !== undefined && (once || approvedVersion === viewing))
    return [
      {
        id: "approved",
        label: words.approvedLabel(approvedVersion, approvedAt),
        text: words.approved(approvedVersion),
        icon: createElement(Check, { size: 16, "aria-hidden": "true" }),
        note: true,
      },
    ];
  if (viewing !== newest) return [];
  const approve = async () => {
    if (approvingRef.current) return;
    approvingRef.current = true;
    setApproving(true);
    try {
      await approval.approve(viewing);
    } finally {
      approvingRef.current = false;
      setApproving(false);
    }
  };
  return [
    {
      id: "approve",
      label: approving
        ? words.approvingLabel(viewing)
        : words.approveLabel(viewing),
      text: approving ? words.approving(viewing) : words.approve(viewing),
      disabled: approving,
      onSelect: () => void approve(),
    },
  ];
}
