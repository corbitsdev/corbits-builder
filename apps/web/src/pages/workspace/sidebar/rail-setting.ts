import { useCallback, useState } from "react";

const STORAGE_PREFIX = "corbits-builder:rail:";

export function railStorageKey(projectId: string): string {
  return `${STORAGE_PREFIX}${projectId}`;
}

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

/** Per-project wide-desktop rail toggle state, persisted in localStorage. */
export function useRailOpen(projectId: string) {
  const [state, setState] = useState(() => ({
    projectId,
    open: readRailOpen(projectId),
  }));
  const open =
    state.projectId === projectId ? state.open : readRailOpen(projectId);

  const setOpen = useCallback(
    (next: boolean) => {
      setState({ projectId, open: next });
      writeRailOpen(projectId, next);
    },
    [projectId],
  );

  const toggle = useCallback(() => {
    setState((current) => {
      const currentOpen =
        current.projectId === projectId
          ? current.open
          : readRailOpen(projectId);
      const next = !currentOpen;
      writeRailOpen(projectId, next);
      return { projectId, open: next };
    });
  }, [projectId]);

  return { open, setOpen, toggle };
}
