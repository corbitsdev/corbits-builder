import { useEffect, useRef, useState, type ReactElement } from "react";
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

// The tabs that are not filed documents: open while what they show is there.
export const isSideTab = (id: string) => id === LIVE_TAB || id === MANUAL_TAB;

/** Where the pane keeps the tab the person was on, per project, in this browser. */
export const paneTabKey = (projectId: string) => `sb.paneTab.${projectId}`;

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

/** Effect-time sync for openTab commands and reload restoration without local setState. */
export function syncPaneSelection(
  refs: PaneSyncRefs,
  args: PaneSelectionArgs,
  documentToOpen: string | null,
): void {
  const memoryKey =
    args.projectId === undefined ? null : paneTabKey(args.projectId);
  const { openTab, plugins, documents, selectedId, onSelect } = args;

  if (openTab !== null && openTab !== refs.lastOpenTab) {
    const id = openTab.value;
    if (plugins.some((tab) => tab.value === id)) {
      refs.lastOpenTab = openTab;
    } else if (isSideTab(id) || documents.some((item) => item.id === id)) {
      refs.lastOpenTab = openTab;
      if (memoryKey !== null) writeStoredPreference(memoryKey, id);
      refs.restoredFor = memoryKey;
      if (!isSideTab(id) && id !== selectedId) onSelect(id);
      return;
    }
  }

  if (memoryKey !== null && refs.restoredFor !== memoryKey) {
    const restorable = availableTab(readStoredPreference(memoryKey), {
      liveApp: args.liveApp !== null,
      manual: args.manual !== null,
      documents,
    });
    if (restorable !== null) {
      refs.restoredFor = memoryKey;
      if (!isSideTab(restorable) && restorable !== selectedId)
        onSelect(restorable);
      return;
    }
  }

  if (documentToOpen !== null && documentToOpen !== selectedId)
    onSelect(documentToOpen);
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
  const explicitId = pickedId ?? args.openTab?.value ?? null;
  const activePlugin =
    explicitId !== null && args.plugins.some((tab) => tab.value === explicitId)
      ? explicitId
      : null;
  const restorable = availableTab(remembered, have);
  const activeSide =
    explicitId !== null && isSideTab(explicitId)
      ? explicitId
      : (explicitId === null || activePlugin !== null) &&
          restorable !== null &&
          isSideTab(restorable)
        ? restorable
        : null;
  const chosenId =
    activeSide === LIVE_TAB && have.liveApp
      ? LIVE_TAB
      : activeSide === MANUAL_TAB && have.manual
        ? MANUAL_TAB
        : args.selectedId;
  const { selectedId: tabId, documentToOpen } = resolveSelection(
    chosenId,
    have.liveApp,
    args.documents,
    explicitId === null ? remembered : null,
  );

  useEffect(() => {
    syncPaneSelection(refs.current, args, documentToOpen);
  }, [args, documentToOpen]);

  const choose = (id: string) => {
    setPicked({ memoryKey, afterOpenTab: args.openTab, id });
    if (args.plugins.some((tab) => tab.value === id)) return;
    if (memoryKey !== null) writeStoredPreference(memoryKey, id);
    refs.current.restoredFor = memoryKey;
    if (!isSideTab(id) && args.documents.some((item) => item.id === id))
      args.onSelect(id);
  };

  return { tabId, openId: activePlugin ?? tabId, choose };
}
