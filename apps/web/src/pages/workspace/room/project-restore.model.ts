import { useState } from "react";
import type { QueryObserverResult } from "@tanstack/react-query";
import { wording } from "../../../config.ts";
import { restoreProject } from "../../../api/projects.ts";
import { humanFaultWithCode } from "../../../lib/human-fault.ts";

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
