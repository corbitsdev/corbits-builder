import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { readProjectValues } from "../../../api/artifacts.ts";
import { keys } from "../../../queries/keys.ts";
import { useUserManual } from "./user-manual.model.ts";

const RUN_VALUE = "stack.run";
const ADDRESS_VALUE = "app.preview";

export function useAppPreview({
  projectId,
  conversationSeq,
  hasFiledManual = false,
}: {
  projectId: string;
  conversationSeq: number;
  hasFiledManual?: boolean;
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
  const queryClient = useQueryClient();
  useEffect(() => {
    void queryClient.invalidateQueries({
      queryKey: keys.projectValues.run(projectId),
    });
    if (!hasFiledManual) {
      void queryClient.invalidateQueries({
        queryKey: keys.userManual.of(projectId),
      });
    }
  }, [queryClient, projectId, conversationSeq, hasFiledManual]);
  const servesApp =
    (declared.data?.[RUN_VALUE] ?? null) !== null ||
    (declared.data?.[ADDRESS_VALUE] ?? null) !== null;
  const liveApp = servesApp ? { projectId } : null;
  const userManual = useUserManual(
    projectId,
    liveApp !== null && !hasFiledManual,
  );

  return { liveApp, userManual };
}
