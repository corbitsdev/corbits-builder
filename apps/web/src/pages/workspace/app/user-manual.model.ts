import { useQuery } from "@tanstack/react-query";
import type { UserManual } from "@corbits-builder/schemas/artifact";
import { readUserManual } from "../../../api/artifacts.ts";
import { keys } from "../../../queries/keys.ts";

export function useUserManual(
  projectId: string,
  enabled: boolean,
): UserManual | null {
  const manual = useQuery({
    queryKey: keys.userManual.of(projectId),
    queryFn: ({ signal }) => readUserManual(projectId, signal),
    enabled,
    refetchOnWindowFocus: false,
    retry: false,
  });
  return enabled ? (manual.data ?? null) : null;
}
