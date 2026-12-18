import { useCallback, useState } from "react";
import { railStorageKey } from "./rail-key.ts";

export { railStorageKey };

export function readRailOpen(projectId: string): boolean {
  try {
    return window.localStorage.getItem(railStorageKey(projectId)) === "open";
  } catch {
    return false;
  }
}

export function writeRailOpen(projectId: string, open: boolean): void {
  try {
    window.localStorage.setItem(
      railStorageKey(projectId),
      open ? "open" : "closed",
    );
  } catch {
    // Storage may be unavailable in private browsing or test environments.
  }
}

const resolveOpen = (
  current: { projectId: string; open: boolean },
  projectId: string,
) => (current.projectId === projectId ? current.open : readRailOpen(projectId));

/** Per-project wide-desktop rail toggle state, persisted in localStorage. */
export function useRailOpen(projectId: string) {
  const [state, setState] = useState(() => ({
    projectId,
    open: readRailOpen(projectId),
  }));
  const open = resolveOpen(state, projectId);

  const setOpen = useCallback(
    (next: boolean) => {
      setState({ projectId, open: next });
      writeRailOpen(projectId, next);
    },
    [projectId],
  );

  const toggle = useCallback(() => {
    setState((current) => {
      const next = !resolveOpen(current, projectId);
      writeRailOpen(projectId, next);
      return { projectId, open: next };
    });
  }, [projectId]);

  return { open, setOpen, toggle };
}
