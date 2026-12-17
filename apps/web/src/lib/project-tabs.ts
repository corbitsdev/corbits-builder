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

/** What the screen shows once tab `id` closes. */
export type AfterClosingTab =
  | { show: "unchanged" }
  | { show: "project"; id: string }
  | { show: "home" };

/**
 * A tab closing off screen leaves the screen as it is. The one on screen hands over to the tab after
 * it, else the one before, and the last one to Home.
 */
export function afterClosingTab(
  tabs: readonly string[],
  id: string,
  shown: string | null,
): AfterClosingTab {
  if (id !== shown) return { show: "unchanged" };
  const at = tabs.indexOf(id);
  const neighbour = at === -1 ? undefined : (tabs[at + 1] ?? tabs[at - 1]);
  return neighbour === undefined
    ? { show: "home" }
    : { show: "project", id: neighbour };
}

export type ProjectTab = { id: string; title: string };

/**
 * The tabs to show from those stored, and the ids to store back. Until the list of projects has
 * loaded no tab can be judged gone, so nothing is to be stored (null); once it has, a tab whose
 * project is gone drops. The project on screen has a tab, at the end unless already open, titled
 * with what it started as until the list names it.
 */
export function keptTabs(args: {
  stored: readonly string[];
  /** The project on screen, or null on any other page. */
  shown: string | null;
  /** What the project on screen started as. */
  shownTitle: string | undefined;
  /** The listed projects; null until the list has loaded. */
  projects: readonly ProjectTab[] | null;
}): { tabs: readonly ProjectTab[]; store: readonly string[] | null } {
  const { stored, shown, shownTitle, projects } = args;
  const titles = new Map(
    projects?.map((project) => [project.id, project.title]),
  );
  if (shown !== null && shownTitle !== undefined && !titles.has(shown))
    titles.set(shown, shownTitle);
  const open = projects === null ? [] : stored.filter((id) => titles.has(id));
  const kept =
    shown !== null && titles.has(shown) ? withTab(open, shown) : open;
  return {
    tabs: kept.map((id) => ({ id, title: titles.get(id) ?? "" })),
    store: projects === null ? null : kept,
  };
}

/**
 * The open tabs, kept to the projects that still exist. The project on screen opens its own tab,
 * whichever way it was reached: a link, the history, the home page or the library.
 */
export function useProjectTabs(args: {
  shown: string | null;
  shownTitle: string | undefined;
  projects: readonly ProjectTab[] | null;
}) {
  const raw = useStoredPreference(PROJECT_TABS_KEY, (value) => value, NO_TABS);
  const { tabs, store } = keptTabs({ ...args, stored: parseProjectTabs(raw) });
  const next = store === null ? null : JSON.stringify(store);
  useEffect(() => {
    if (next !== null && next !== raw)
      writeStoredPreference(PROJECT_TABS_KEY, next);
  }, [next, raw]);
  return {
    tabs,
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
        JSON.stringify(tabs.map((tab) => tab.id).filter((tab) => tab !== id)),
      ),
  };
}
