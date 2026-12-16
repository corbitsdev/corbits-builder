import { type } from "arktype";
import { useEffect } from "react";
import { readJson } from "./json.ts";
import {
  readStoredPreference,
  useStoredPreference,
  writeStoredPreference,
} from "./stored-preference.ts";

/** The projects open as tabs in the shell's header, in their order, in this browser. */
const PROJECT_TABS_KEY = "builder-project-tabs";

const NO_TABS = "[]";

const tabIds = type("string[]");

export const parseProjectTabs = (raw: string): readonly string[] =>
  readJson(raw, tabIds) ?? [];

/** The tabs with `id` at the end, unless it is already open. */
export const withTab = (tabs: readonly string[], id: string) =>
  tabs.includes(id) ? tabs : [...tabs, id];

/** The tab that takes over when `id` closes: the one after it, else the one before, else none. */
export function neighbourTab(
  tabs: readonly string[],
  id: string,
): string | null {
  const at = tabs.indexOf(id);
  if (at === -1) return null;
  return tabs[at + 1] ?? tabs[at - 1] ?? null;
}

/**
 * The open tabs, kept to the projects that still exist. The project on screen opens its own tab,
 * whichever way it was reached: a link, the history, the home page or the library.
 */
export function useProjectTabs(args: {
  /** The project on screen, or null on any other page. */
  shown: string | null;
  /** What the project on screen started as, its tab's title while the list has yet to name it. */
  shownTitle: string | undefined;
  /** The listed projects; null until the list has loaded, while no tab can be judged. */
  projects: readonly { id: string; title: string }[] | null;
}) {
  const { shown, shownTitle, projects } = args;
  const raw = useStoredPreference(PROJECT_TABS_KEY, (value) => value, NO_TABS);
  const stored = parseProjectTabs(raw);
  const titles = new Map(
    projects?.map((project) => [project.id, project.title]),
  );
  if (shown !== null && shownTitle !== undefined && !titles.has(shown))
    titles.set(shown, shownTitle);
  const open = projects === null ? [] : stored.filter((id) => titles.has(id));
  const kept =
    shown !== null && titles.has(shown) ? withTab(open, shown) : open;
  const next = JSON.stringify(kept);
  useEffect(() => {
    if (projects !== null && next !== raw)
      writeStoredPreference(PROJECT_TABS_KEY, next);
  }, [projects, next, raw]);
  return {
    tabs: kept.map((id) => ({ id, title: titles.get(id) ?? "" })),
    /**
     * Opens a tab at the end without showing it, for a project the list already names; read from
     * storage, since it may come long after this render.
     */
    open: (id: string) =>
      writeStoredPreference(
        PROJECT_TABS_KEY,
        JSON.stringify(
          withTab(
            parseProjectTabs(readStoredPreference(PROJECT_TABS_KEY) ?? NO_TABS),
            id,
          ),
        ),
      ),
    close: (id: string) =>
      writeStoredPreference(
        PROJECT_TABS_KEY,
        JSON.stringify(kept.filter((tab) => tab !== id)),
      ),
  };
}
