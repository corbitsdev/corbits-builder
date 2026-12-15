import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { readProjectValues } from "../../../api/artifacts.ts";
import { keys } from "../../../queries/keys.ts";
import type { RoomSnapshot } from "../pane/load-room.ts";
import { useUserManual } from "./user-manual.model.ts";

const RUN_VALUE = "stack.run";
const ADDRESS_VALUE = "app.preview";

export function useAppPreview({
  projectId,
  snapshot,
}: {
  projectId: string;
  snapshot: RoomSnapshot;
}) {
  // Only a project that says how its program starts or where it runs serves something to preview,
  // whatever its stack; a command-line tool has neither.
  const declared = useQuery({
    queryKey: keys.projectValues.run(projectId),
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      readProjectValues(projectId, [RUN_VALUE, ADDRESS_VALUE], signal),
  });
  // A declaration is a command the coordinator or an agent ran, so the conversation moved with it.
  const queryClient = useQueryClient();
  const eventCount = snapshot.conversation.events?.length;
  useEffect(() => {
    void queryClient.invalidateQueries({
      queryKey: keys.projectValues.run(projectId),
    });
  }, [queryClient, projectId, eventCount]);
  const servesApp =
    (declared.data?.[RUN_VALUE] ?? null) !== null ||
    (declared.data?.[ADDRESS_VALUE] ?? null) !== null;
  const liveApp = servesApp ? { projectId } : null;
  const userManual = useUserManual(projectId, liveApp !== null);

  return { liveApp, userManual };
}
