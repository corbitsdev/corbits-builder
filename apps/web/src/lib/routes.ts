export function projectInUrl(): string | null {
  const [, projectId] =
    /^\/project\/(.+)$/.exec(window.location.pathname) ?? [];
  return projectId ? decodeURIComponent(projectId) : null;
}

/** An invitation link: `/invite/<id>`. */
export function inviteInUrl(): string | null {
  const [, invitationId] =
    /^\/invite\/(.+)$/.exec(window.location.pathname) ?? [];
  return invitationId ? decodeURIComponent(invitationId) : null;
}

/** pushState fires no event, so the history subscribers are told directly. */
export function navigate(path: string): void {
  if (window.location.pathname === path) return;
  window.history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function writeProjectUrl(projectId: string | null): void {
  const path = projectId ? `/project/${encodeURIComponent(projectId)}` : "/";
  if (window.location.pathname === path) return;
  window.history.pushState(
    null,
    "",
    projectId ? path : path + window.location.search,
  );
}

const SETTINGS_PARAMS = ["view", "tab", "focus"] as const;

/** pushState and replaceState fire nothing, so Settings' own writes are announced by name. */
const SETTINGS_CHANGED = "builder:settings";

/** Settings opens over the page, so it rides on that page's address: `?view=settings&tab=…`. */
export function settingsInUrl(): boolean {
  return new URLSearchParams(window.location.search).get("view") === "settings";
}

/** Replaces rather than pushes: opening and closing Settings are never Back steps. */
function writeSettingsUrl(edit: (search: URLSearchParams) => void): void {
  const url = new URL(window.location.href);
  edit(url.searchParams);
  window.history.replaceState(window.history.state, "", url);
  window.dispatchEvent(new Event(SETTINGS_CHANGED));
}

export function openSettingsUrl(tab?: string): void {
  writeSettingsUrl((search) => {
    search.set("view", "settings");
    if (tab !== undefined) search.set("tab", tab);
  });
}

export function closeSettingsUrl(): void {
  writeSettingsUrl((search) => {
    for (const key of SETTINGS_PARAMS) search.delete(key);
  });
}

export function subscribeToSettings(onChange: () => void): () => void {
  window.addEventListener(SETTINGS_CHANGED, onChange);
  const unsubscribeHistory = subscribeToHistory(onChange);
  return () => {
    window.removeEventListener(SETTINGS_CHANGED, onChange);
    unsubscribeHistory();
  };
}

export function subscribeToHistory(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
}

/** Links from before path routing (`/#/project/<id>`) still open what they named. */
export function redirectHashLink(): void {
  const { hash, search } = window.location;
  if (hash.startsWith("#/"))
    window.history.replaceState(null, "", hash.slice(1) + search);
}
