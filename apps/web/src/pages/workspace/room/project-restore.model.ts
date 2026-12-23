import { useState } from "react";
import type { QueryObserverResult } from "@tanstack/react-query";
import { wording } from "../../../config.ts";
import { restoreProject } from "../../../api/projects.ts";
import { humanFaultWithCode } from "../../../lib/human-fault.ts";
import {
  useProjectRemoval,
  type DeleteDialogProps,
} from "../../project-menu.model.ts";
import type { RemovalBar } from "../prompt/prompt-box.types.ts";
import type { RemovalPlan } from "../sidebar/project-outline.ts";
import type { ReadyRoomProps } from "./room-gate.model.ts";

export function useProjectRestore({
  projectId,
  refetchProject,
  onChanged,
}: {
  projectId: string;
  /** Reads the project again, so the room sees it active. */
  refetchProject: () => Promise<QueryObserverResult>;
  onChanged: () => void;
}) {
  const [restoring, setRestoring] = useState(false);
  const [restoreFault, setRestoreFault] = useState<string | null>(null);
  const restore = async () => {
    setRestoring(true);
    setRestoreFault(null);
    try {
      await restoreProject(projectId);
      await refetchProject();
      onChanged();
    } catch (cause) {
      setRestoreFault(
        await humanFaultWithCode(cause, wording.archivedProject.restoreFailed),
      );
    } finally {
      setRestoring(false);
    }
  };
  return {
    restoring,
    fault: restoreFault,
    onRestore: () => void restore(),
  };
}

/** Looks for a folder project's missing folder again by reading the project afresh. */
export function useFolderRetry(
  refetchProject: () => Promise<QueryObserverResult>,
) {
  const [retrying, setRetrying] = useState(false);
  const retry = async () => {
    setRetrying(true);
    try {
      await refetchProject();
    } finally {
      setRetrying(false);
    }
  };
  return { retrying, onRetry: () => void retry() };
}

/** The project's started removal as the foot and the plan of the room show it, and its dialog. */
export function useRoomRemoval({
  projectId,
  projectTitle,
  status,
  removal,
  mayChange,
  onChanged,
  onProjectError,
  onNewProject,
}: Pick<
  ReadyRoomProps,
  | "projectId"
  | "projectTitle"
  | "status"
  | "removal"
  | "mayChange"
  | "onChanged"
  | "onProjectError"
  | "onNewProject"
>): {
  bar: RemovalBar | null;
  plan: RemovalPlan | undefined;
  dialog: DeleteDialogProps | null;
} {
  const started =
    removal === undefined ||
    removal.status === "none" ||
    removal.startedAt === undefined
      ? undefined
      : { status: removal.status, startedAt: removal.startedAt };
  const { onDelete, onShow, onCancel, busy, dialog } = useProjectRemoval({
    project: {
      id: projectId,
      title: projectTitle,
      archivedAt: null,
      shippedAt: null,
      ...(started === undefined ? {} : { removal: started }),
    },
    onChanged,
    onError: onProjectError,
    onGone: onNewProject,
  });
  if (status === "archived" || removal === undefined || started === undefined)
    return { bar: null, plan: undefined, dialog };
  return {
    bar: {
      status: started.status,
      approved: removal.approved,
      left: removal.blockers.length,
      actions: mayChange ? { onDelete, onCancel, busy } : null,
    },
    plan: { steps: removal.approved, onOpen: onShow },
    dialog,
  };
}
