/**
 * Whether the sidebar is open, in a project and outside one alike. On a wide
 * window the person's choice is kept in this browser. Below a width, the
 * room's wider than the other pages', it is a drawer: it starts shut whatever
 * the wide choice is, opens only when the person opens it, and shuts again as
 * they go somewhere.
 */
import { useCallback, useState, useSyncExternalStore } from "react";
import {
  useStoredPreference,
  writeStoredPreference,
} from "./stored-preference.ts";

/** The open or closed sidebar, in this browser; a project's room keeps it here too. */
export const SIDEBAR_KEY = "builder-project-sidebar";

/** Expanded until the person collapses it, so the plan, the files and the sections are in sight. */
export const SIDEBAR_DEFAULT = "open";

// The width below which the sidebar outside a project is a drawer.
const NARROW_QUERY = "(max-width: 899px)";

/**
 * The width below which a project's room makes its sidebar a drawer: the sidebar beside a 48rem
 * column and its margins no longer fits.
 */
export const ROOM_NARROW_QUERY = "(width < 79rem)";

export const parseSidebarOpen = (raw: string): "open" | "closed" | null =>
  raw === "open" || raw === "closed" ? raw : null;

export function useSidebar(narrowQuery = NARROW_QUERY) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const subscribe = useCallback(
    (changed: () => void) => {
      const query = window.matchMedia(narrowQuery);
      const onChange = () => {
        setDrawerOpen(false);
        changed();
      };
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    [narrowQuery],
  );
  const narrow = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(narrowQuery).matches,
    () => false,
  );
  const stored = useStoredPreference(
    SIDEBAR_KEY,
    parseSidebarOpen,
    SIDEBAR_DEFAULT,
  );
  return {
    open: narrow ? drawerOpen : stored === "open",
    /** The window is narrow, so the open sidebar lies over the page. */
    drawer: narrow,
    toggle: () => {
      if (narrow) setDrawerOpen(!drawerOpen);
      else
        writeStoredPreference(
          SIDEBAR_KEY,
          stored === "open" ? "closed" : "open",
        );
    },
    /** The person went somewhere from the sidebar; as a drawer it gets out of the way. */
    leave: () => setDrawerOpen(false),
  };
}
