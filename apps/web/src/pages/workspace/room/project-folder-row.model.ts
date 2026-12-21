import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import type { AppFolderIsolation } from "@corbits-builder/schemas/project";
import { setProjectIsolation } from "../../../api/projects.ts";
import {
  settledFolder,
  type ProjectFolderRow,
} from "../../../components/composer/project-folder.ts";
import { wording } from "../../../config.ts";
import { humanFaultWithCode } from "../../../lib/human-fault.ts";
import type { ReadyRoomProps } from "./room-gate.model.ts";

const text = wording.projectFolder.sandbox;

/** The row under a folder project's prompt box; null for a project Builder keeps itself. */
export function useProjectFolderRow({
  projectId,
  appFolder,
  refetchProject,
}: Pick<
  ReadyRoomProps,
  "projectId" | "appFolder" | "refetchProject"
>): ProjectFolderRow | null {
  const change = useMutation({
    // One after another, so the last mode the person chose is the one that stays.
    scope: { id: `isolation:${projectId}` },
    mutationFn: async (isolation: AppFolderIsolation) => {
      await setProjectIsolation(projectId, isolation);
      await refetchProject();
    },
    onError: async (cause) => {
      toast.error(await humanFaultWithCode(cause, text.changeFailed));
    },
  });
  if (appFolder === undefined) return null;
  return settledFolder(appFolder.path, {
    isolation: change.isPending ? change.variables : appFolder.isolation,
    onChange: change.mutate,
    sandboxedHint: text.stopsCoder,
  });
}
