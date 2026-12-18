import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactElement,
} from "react";
import type { UserManual } from "@corbits-builder/schemas/artifact";
import {
  readStoredPreference,
  writeStoredPreference,
} from "../../../lib/stored-preference.ts";
import { LIVE_TAB, MANUAL_TAB } from "../tab-follow.ts";
import type { PaneDocument } from "./pane-documents.ts";
import type { PluginTab } from "../screens/plugin-screens.tsx";

type PaneSelectionArgs = {
  projectId: string | undefined;
  manual: UserManual | null;
  openTab: { value: string } | null;
  liveApp: ReactElement | null;
  documents: readonly PaneDocument[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  plugins: readonly PluginTab[];
};

type PickedTab = {
  memoryKey: string | null;
  afterOpenTab: { value: string } | null;
  id: string;
};

export type PaneSyncRefs = {
  lastOpenTab: { value: string } | null;
  restoredFor: string | null;
};

export type ProjectOpenState = {
  projectId: string;
  open: boolean;
};

type PaneSyncInput = {
  memoryKey: string | null;
  openTab: { value: string } | null;
  openTabKind: "plugin" | "tab" | null;
  restorable: string | null;
  selectedId: string | null;
  documentToOpen: string | null;
  onSelect: (id: string) => void;
};

// The tabs that are not filed documents: open while what they show is there.
export const isSideTab = (id: string) => id === LIVE_TAB || id === MANUAL_TAB;

/** Where the pane keeps the tab the person was on, per project, in this browser. */
export const paneTabKey = (projectId: string) => `sb.paneTab.${projectId}`;

/** Where the room keeps whether the project pane was open, per project, in this browser. */
export const projectOpenKey = (projectId: string) =>
  `sb.projectOpen.${projectId}`;

export function readProjectOpen(projectId: string): boolean {
  return readStoredPreference(projectOpenKey(projectId)) === "open";
}

export function writeProjectOpen(projectId: string, open: boolean): void {
  writeStoredPreference(projectOpenKey(projectId), open ? "open" : "closed");
}

/** Derives whether the project pane is open for the current project without render or effect latches. */
export function resolveProjectOpen(
  current: ProjectOpenState | null,
  projectId: string,
  archived: boolean,
): boolean {
  if (current !== null && current.projectId === projectId) return current.open;
  return archived ? false : readProjectOpen(projectId);
}

/** What the pane shows when nothing is chosen: the live app, else the latest document, else null. */
export function defaultTab(
  liveApp: boolean,
  documents: readonly PaneDocument[],
): string | null {
  return liveApp ? LIVE_TAB : (documents.at(-1)?.id ?? null);
}

/** The remembered tab when the pane can show it now, else null. */
export function availableTab(
  id: string | null,
  have: {
    liveApp: boolean;
    manual: boolean;
    documents: readonly PaneDocument[];
  },
): string | null {
  if (id === null) return null;
  if (id === LIVE_TAB) return have.liveApp ? id : null;
  if (id === MANUAL_TAB) return have.manual ? id : null;
  return have.documents.some((item) => item.id === id) ? id : null;
}

/** The pane's selection once the person's choice is read, else the remembered or default tab. */
export function resolveSelection(
  chosenId: string | null,
  liveApp: boolean,
  documents: readonly PaneDocument[],
  remembered: string | null = null,
): { selectedId: string | null; documentToOpen: string | null } {
  if (chosenId !== null) return { selectedId: chosenId, documentToOpen: null };
  if (
    remembered !== null &&
    !isSideTab(remembered) &&
    documents.some((item) => item.id === remembered)
  ) {
    return { selectedId: null, documentToOpen: remembered };
  }
  const fallback = defaultTab(liveApp, documents);
  return fallback === LIVE_TAB
    ? { selectedId: LIVE_TAB, documentToOpen: null }
    : { selectedId: null, documentToOpen: fallback };
}

function openTabKindOf(
  id: string | null,
  plugins: readonly PluginTab[],
  documents: readonly PaneDocument[],
): "plugin" | "tab" | null {
  if (id === null) return null;
  if (plugins.some((tab) => tab.value === id)) return "plugin";
  return isSideTab(id) || documents.some((item) => item.id === id)
    ? "tab"
    : null;
}

function applyPaneSync(refs: PaneSyncRefs, input: PaneSyncInput): void {
  const { memoryKey, openTab, openTabKind, restorable, selectedId } = input;
  if (openTab !== null && openTab !== refs.lastOpenTab) {
    if (openTabKind === "plugin") {
      refs.lastOpenTab = openTab;
    } else if (openTabKind === "tab") {
      refs.lastOpenTab = openTab;
      if (memoryKey !== null) writeStoredPreference(memoryKey, openTab.value);
      refs.restoredFor = memoryKey;
      if (!isSideTab(openTab.value) && openTab.value !== selectedId)
        input.onSelect(openTab.value);
      return;
    }
  }
  if (
    memoryKey !== null &&
    refs.restoredFor !== memoryKey &&
    restorable !== null
  ) {
    refs.restoredFor = memoryKey;
    if (!isSideTab(restorable) && restorable !== selectedId)
      input.onSelect(restorable);
    return;
  }
  if (input.documentToOpen !== null && input.documentToOpen !== selectedId)
    input.onSelect(input.documentToOpen);
}

/** Effect-time sync for openTab commands and reload restoration without local setState. */
export function syncPaneSelection(
  refs: PaneSyncRefs,
  args: PaneSelectionArgs,
  documentToOpen: string | null,
): void {
  const memoryKey =
    args.projectId === undefined ? null : paneTabKey(args.projectId);
  const restorable =
    memoryKey === null
      ? null
      : availableTab(readStoredPreference(memoryKey), {
          liveApp: args.liveApp !== null,
          manual: args.manual !== null,
          documents: args.documents,
        });
  applyPaneSync(refs, {
    memoryKey,
    openTab: args.openTab,
    openTabKind: openTabKindOf(
      args.openTab?.value ?? null,
      args.plugins,
      args.documents,
    ),
    restorable,
    selectedId: args.selectedId,
    documentToOpen,
    onSelect: args.onSelect,
  });
}

export function usePaneSelection(args: PaneSelectionArgs) {
  const memoryKey =
    args.projectId === undefined ? null : paneTabKey(args.projectId);
  const have = {
    liveApp: args.liveApp !== null,
    manual: args.manual !== null,
    documents: args.documents,
  };
  const [picked, setPicked] = useState<PickedTab | null>(null);
  const refs = useRef<PaneSyncRefs>({ lastOpenTab: null, restoredFor: null });

  const pickedId =
    picked !== null &&
    picked.memoryKey === memoryKey &&
    picked.afterOpenTab === args.openTab
      ? picked.id
      : null;
  const remembered =
    memoryKey === null ? null : readStoredPreference(memoryKey);
  const rawExplicitId = pickedId ?? args.openTab?.value ?? null;
  const activePlugin =
    rawExplicitId !== null &&
    args.plugins.some((tab) => tab.value === rawExplicitId)
      ? rawExplicitId
      : null;
  const explicitSide =
    rawExplicitId !== null && isSideTab(rawExplicitId) ? rawExplicitId : null;
  const explicitDocument =
    rawExplicitId !== null &&
    args.documents.some((item) => item.id === rawExplicitId)
      ? rawExplicitId
      : null;
  const explicitId = activePlugin ?? explicitSide ?? explicitDocument;
  const restorable = availableTab(remembered, have);
  const activeSide =
    explicitSide ??
    ((explicitId === null || activePlugin !== null) &&
    restorable !== null &&
    isSideTab(restorable)
      ? restorable
      : null);
  const chosenId =
    activeSide === LIVE_TAB && have.liveApp
      ? LIVE_TAB
      : activeSide === MANUAL_TAB && have.manual
        ? MANUAL_TAB
        : (explicitDocument ?? args.selectedId);
  const { selectedId: tabId, documentToOpen } = resolveSelection(
    chosenId,
    have.liveApp,
    args.documents,
    explicitId === null ? remembered : null,
  );
  const openTabKind = openTabKindOf(
    args.openTab?.value ?? null,
    args.plugins,
    args.documents,
  );
  const onSelectEvent = useEffectEvent(args.onSelect);

  useEffect(() => {
    applyPaneSync(refs.current, {
      memoryKey,
      openTab: args.openTab,
      openTabKind,
      restorable,
      selectedId: args.selectedId,
      documentToOpen,
      onSelect: onSelectEvent,
    });
  }, [
    memoryKey,
    args.openTab,
    openTabKind,
    restorable,
    args.selectedId,
    documentToOpen,
  ]);

  const choose = (id: string) => {
    const isPlugin = args.plugins.some((tab) => tab.value === id);
    if (isPlugin || isSideTab(id)) {
      setPicked({ memoryKey, afterOpenTab: args.openTab, id });
      if (isPlugin) return;
      if (memoryKey !== null) writeStoredPreference(memoryKey, id);
      refs.current.restoredFor = memoryKey;
      return;
    }
    setPicked(null);
    if (memoryKey !== null) writeStoredPreference(memoryKey, id);
    refs.current.restoredFor = memoryKey;
    if (args.documents.some((item) => item.id === id)) args.onSelect(id);
  };

  return { tabId, openId: activePlugin ?? tabId, choose };
}
