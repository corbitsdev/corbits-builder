import { queryOptions, useQuery } from "@tanstack/react-query";
import { readProjectActivity } from "../../api/activity.ts";
import { keys } from "../../queries/keys.ts";

const POLL_MS = 10_000;
const BUSY_POLL_MS = 3_000;

export function projectActivityQuery(projectId: string) {
  return queryOptions({
    queryKey: keys.projectActivity.of(projectId),
    queryFn: ({ signal }) => readProjectActivity(projectId, signal),
    // While the coordinator is mid-turn, each step reads sooner.
    refetchInterval: (query) => {
      const agents = query.state.data?.agents;
      return agents !== undefined && agents.length > 0 ? BUSY_POLL_MS : POLL_MS;
    },
    refetchOnWindowFocus: false,
  });
}

export function useProjectActivity(projectId: string) {
  return useQuery(projectActivityQuery(projectId));
}
