import { useEffect, useEffectEvent, useSyncExternalStore } from "react";
import { wording } from "../config.ts";
import {
  useStoredPreference,
  writeStoredPreference,
} from "./stored-preference.ts";

/** The open or closed sidebar, in this browser; a project's room keeps it here too. */
const SIDEBAR_KEY = "builder-project-sidebar";

/** Open until the person hides it, so the plan, the files and the sections are in sight. */
const SIDEBAR_DEFAULT = "open";

/** The sidebar's element, which the header's toggle names as what it shows and hides. */
export const SIDEBAR_ID = "sidebar";

// The platform's own modifier, so the shortcut, its announced keys and its tooltip agree.
const mac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.userAgent);

/** The keys that show and hide the sidebar from anywhere, as announced and as written. */
export const SIDEBAR_SHORTCUT = mac
  ? { key: "Meta+Backslash", words: wording.shell.sidebarShortcut.mac }
  : { key: "Control+Backslash", words: wording.shell.sidebarShortcut.other };

/** Shows and hides the sidebar on its shortcut, from anywhere, while the page has a sidebar. */
export function useSidebarShortcut(toggle: (() => void) | null) {
  const toggleByKey = useEffectEvent(() => toggle?.());
  const enabled = toggle !== null;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "\\" || !(mac ? event.metaKey : event.ctrlKey)) return;
      event.preventDefault();
      toggleByKey();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [enabled]);
}

/**
 * The width below which the sidebar is a drawer over the page: the sidebar beside a 48rem column
 * and its margins no longer fits.
 */
const NARROW_QUERY = "(width < 79rem)";

const parseSidebarOpen = (raw: string): "open" | "closed" | null =>
  raw === "open" || raw === "closed" ? raw : null;

// The drawer's state is shared rather than each caller's own, so the header's toggle opens the
// drawer the room draws. It is not kept: a drawer left open would cover the page on the next visit.
let drawerOpen = false;
const drawerListeners = new Set<() => void>();

function setDrawerOpen(next: boolean) {
  if (drawerOpen === next) return;
  drawerOpen = next;
  for (const listener of drawerListeners) listener();
}

const subscribeDrawer = (changed: () => void) => {
  drawerListeners.add(changed);
  return () => drawerListeners.delete(changed);
};

const subscribeNarrow = (changed: () => void) => {
  const query = window.matchMedia(NARROW_QUERY);
  const onChange = () => {
    setDrawerOpen(false);
    changed();
  };
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

export function useSidebar() {
  const narrow = useSyncExternalStore(
    subscribeNarrow,
    () => window.matchMedia(NARROW_QUERY).matches,
    () => false,
  );
  const drawer = useSyncExternalStore(
    subscribeDrawer,
    () => drawerOpen,
    () => false,
  );
  const stored = useStoredPreference(
    SIDEBAR_KEY,
    parseSidebarOpen,
    SIDEBAR_DEFAULT,
  );
  return {
    open: narrow ? drawer : stored === "open",
    /** The window is narrow, so the open sidebar lies over the page. */
    drawer: narrow,
    toggle: () => {
      if (narrow) setDrawerOpen(!drawer);
      else
        writeStoredPreference(
          SIDEBAR_KEY,
          stored === "open" ? "closed" : "open",
        );
    },
    /** The person went somewhere from the sidebar, or away from it; as a drawer it gets out of the way. */
    leave: () => setDrawerOpen(false),
  };
}
