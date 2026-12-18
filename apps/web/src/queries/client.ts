import { QueryClient } from "@tanstack/react-query";

/**
 * The one query client, module-level so code outside the component tree can
 * invalidate what it knows has changed.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      refetchOnWindowFocus: true,
      refetchIntervalInBackground: false,
      retry: 1,
    },
  },
});

/** Clears the in-memory query cache. */
export async function clearQueryCache(): Promise<void> {
  queryClient.clear();
}
