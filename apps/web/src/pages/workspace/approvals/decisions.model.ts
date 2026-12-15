import { useEffect, useEffectEvent } from "react";
import {
  queryOptions,
  skipToken,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { wording } from "../../../config.ts";
import { openDecisions } from "../../../api/conversation.ts";
import { humanFault } from "../../../lib/human-fault.ts";
import { keys } from "../../../queries/keys.ts";
import { useProjectActivity } from "../project-activity.ts";
import type { RoomSnapshot } from "../pane/load-room.ts";

// Only an active project has a coordinator whose park can be open. Never shown from an earlier
// visit, saved or in memory: a park released since would be offered again.
export function openDecisionsQuery(projectId: string, active: boolean) {
  return queryOptions({
    queryKey: keys.openDecisions.of(projectId),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    meta: { persist: false },
    refetchOnWindowFocus: false,
    queryFn: active ? () => openDecisions(projectId) : skipToken,
  });
}

export function useDecisions({
  projectId,
  status,
  snapshot,
}: {
  projectId: string;
  status: string;
  /** Each new read of the room reads the park and the activity again. */
  snapshot: RoomSnapshot;
}) {
  const queryClient = useQueryClient();
  const decisions = useQuery(
    openDecisionsQuery(projectId, status === "active"),
  );
  // Once per outage: each failed poll is a new error, and a dismissed toast stays dismissed.
  const reportDecisionsError = useEffectEvent(() => {
    toast.error(humanFault(decisions.error, wording.approval.notRead), {
      id: "waits-read",
    });
  });
  useEffect(() => {
    if (decisions.isError) reportDecisionsError();
  }, [decisions.isError]);
  const activity = useProjectActivity(projectId);
  const reportActivityError = useEffectEvent(() => {
    toast.error(humanFault(activity.error, wording.activity.notRead), {
      id: "activity-read",
    });
  });
  useEffect(() => {
    if (activity.isError) reportActivityError();
  }, [activity.isError]);
  // A room that moved may mean a message reached the coordinator from elsewhere; read who is at
  // work and the open park.
  useEffect(() => {
    void queryClient.invalidateQueries({
      queryKey: keys.projectActivity.of(projectId),
    });
    void queryClient.invalidateQueries({
      queryKey: keys.openDecisions.of(projectId),
    });
  }, [projectId, queryClient, snapshot]);

  return {
    /** The open park; undefined until read. */
    waits: decisions.data,
    /** Who is at work, as the server's activity read last saw it. */
    activity: activity.data,
  };
}
