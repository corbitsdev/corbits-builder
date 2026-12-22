import { useQuery } from "@tanstack/react-query";
import { getServerFeatures } from "../api/auth.ts";
import { keys } from "./keys.ts";

export function useServerFeatures() {
  return useQuery({
    queryKey: keys.serverFeatures,
    queryFn: getServerFeatures,
    staleTime: 60_000,
    meta: { persist: false },
  });
}
