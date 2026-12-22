import { queryOptions } from "@tanstack/react-query";
import { listProjectArtifacts } from "../api/artifacts.ts";
import { keys } from "./keys.ts";

/** What a project has filed, as its room and its card both read it. */
export const projectArtifactsQuery = (projectId: string) =>
  queryOptions({
    queryKey: keys.artifacts.of(projectId),
    retry: false,
    queryFn: ({ signal }) => listProjectArtifacts(projectId, signal),
  });
