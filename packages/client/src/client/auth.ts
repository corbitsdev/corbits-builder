import type { ClientDeps, ProductApiClient } from "./shared";

export function buildAuthMethods(
  deps: ClientDeps,
): Pick<ProductApiClient, "memberships" | "workspaces" | "createWorkspace"> {
  const { request } = deps;
  return {
    memberships(query, signal) {
      const search = new URLSearchParams();
      if (query?.cursor) search.set("cursor", query.cursor);
      if (query?.limit !== undefined) search.set("limit", String(query.limit));
      const qs = search.toString();
      return request(`/api/me/memberships${qs ? `?${qs}` : ""}`, signal);
    },
    workspaces(signal) {
      return request("/api/workspaces", signal);
    },
    createWorkspace(input, signal) {
      return request("/api/workspaces", signal, input);
    },
  };
}
