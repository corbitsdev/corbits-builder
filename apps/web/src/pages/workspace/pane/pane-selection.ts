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
import { LIVE_TAB, MANUAL_TAB, USER_MANUAL_TAB } from "../tab-follow.ts";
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

export type PaneTabState = {
  projectId: string;
  value: string;
  filedCount: number | null;
};

type PaneSyncInput = {
  memoryKey: string | null;
  openTab: { value: string } | null;
  openTabValue: string | null;
  openTabKind: "plugin" | "tab" | null;
  explicitDocument: string | null;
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

/**
 * The room's active open-tab command, expired once a newer document is filed or once a live manual
 * preview cuts over to the filed user manual document.
 */
export function resolveActivePaneTab(
  paneTab: PaneTabState | null,
  projectId: string,
  filedCount: number,
  hasFiledManual: boolean,
): PaneTabState | null {
  if (paneTab === null || paneTab.projectId !== projectId) return null;
  if (paneTab.value === MANUAL_TAB && hasFiledManual) return null;
  if (paneTab.filedCount !== null && paneTab.filedCount !== filedCount) {
    return null;
  }
  return paneTab;
}

/** What the pane shows when nothing is chosen: the live app, else the latest document, else null. */
export function defaultTab(
  liveApp: boolean,
  documents: readonly PaneDocument[],
): string | null {
  return liveApp ? LIVE_TAB : (documents.at(-1)?.id ?? null);
}

function normalizeTab(
  id: string | null,
  documents: readonly PaneDocument[],
): string | null {
  if (
    id === MANUAL_TAB &&
    documents.some((item) => item.id === USER_MANUAL_TAB)
  ) {
    return USER_MANUAL_TAB;
  }
  return id;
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
  const normalized = normalizeTab(id, have.documents);
  if (normalized === null) return null;
  if (normalized === LIVE_TAB) return have.liveApp ? normalized : null;
  if (normalized === MANUAL_TAB) return have.manual ? normalized : null;
  return have.documents.some((item) => item.id === normalized)
    ? normalized
    : null;
}

/** The pane's selection once the person's choice is read, else the remembered or default tab. */
export function resolveSelection(
  chosenId: string | null,
  liveApp: boolean,
  documents: readonly PaneDocument[],
  remembered: string | null = null,
): { selectedId: string | null; documentToOpen: string | null } {
  if (chosenId !== null) return { selectedId: chosenId, documentToOpen: null };
  const rememberedTarget = normalizeTab(remembered, documents);
  if (
    rememberedTarget !== null &&
    !isSideTab(rememberedTarget) &&
    documents.some((item) => item.id === rememberedTarget)
  ) {
    return { selectedId: null, documentToOpen: rememberedTarget };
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
  const {
    memoryKey,
    openTab,
    openTabValue,
    openTabKind,
    explicitDocument,
    restorable,
    selectedId,
  } = input;
  if (openTab !== null && openTab !== refs.lastOpenTab) {
    if (openTabKind === "plugin") {
      refs.lastOpenTab = openTab;
    } else if (openTabKind === "tab" && openTabValue !== null) {
      refs.lastOpenTab = openTab;
      if (memoryKey !== null) writeStoredPreference(memoryKey, openTabValue);
      refs.restoredFor = memoryKey;
      if (!isSideTab(openTabValue) && openTabValue !== selectedId)
        input.onSelect(openTabValue);
      return;
    }
  }
  if (explicitDocument !== null && explicitDocument !== selectedId) {
    if (memoryKey !== null) writeStoredPreference(memoryKey, explicitDocument);
    refs.restoredFor = memoryKey;
    input.onSelect(explicitDocument);
    return;
  }
  if (
    memoryKey !== null &&
    refs.restoredFor !== memoryKey &&
    restorable !== null
  ) {
    refs.restoredFor = memoryKey;
    if (restorable !== readStoredPreference(memoryKey))
      writeStoredPreference(memoryKey, restorable);
    if (!isSideTab(restorable) && restorable !== selectedId)
      input.onSelect(restorable);
    return;
  }
  if (
    memoryKey !== null &&
    restorable === USER_MANUAL_TAB &&
    readStoredPreference(memoryKey) === MANUAL_TAB
  ) {
    writeStoredPreference(memoryKey, USER_MANUAL_TAB);
    if (USER_MANUAL_TAB !== selectedId) input.onSelect(USER_MANUAL_TAB);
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
  const openTabValue = args.openTab?.value ?? null;
  const explicitDocument =
    openTabValue !== null &&
    !isSideTab(openTabValue) &&
    args.documents.some((item) => item.id === openTabValue)
      ? openTabValue
      : null;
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
    openTabValue,
    openTabKind: openTabKindOf(openTabValue, args.plugins, args.documents),
    explicitDocument,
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

  const rawPickedId =
    picked !== null &&
    picked.memoryKey === memoryKey &&
    picked.afterOpenTab === args.openTab
      ? picked.id
      : null;
  const pickedId =
    rawPickedId !== null &&
    ((isSideTab(rawPickedId) &&
      availableTab(rawPickedId, have) === rawPickedId) ||
      args.plugins.some((tab) => tab.value === rawPickedId))
      ? rawPickedId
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
  const openTabValue = args.openTab?.value ?? null;
  const openTabKind = openTabKindOf(openTabValue, args.plugins, args.documents);
  const onSelectEvent = useEffectEvent(args.onSelect);

  useEffect(() => {
    applyPaneSync(refs.current, {
      memoryKey,
      openTab: args.openTab,
      openTabValue,
      openTabKind,
      explicitDocument,
      restorable,
      selectedId: args.selectedId,
      documentToOpen,
      onSelect: onSelectEvent,
    });
  }, [
    memoryKey,
    args.openTab,
    openTabValue,
    openTabKind,
    explicitDocument,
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
