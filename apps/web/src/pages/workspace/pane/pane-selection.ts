import { useEffect, useRef, useState, type ReactElement } from "react";
import type { UserManual } from "@corbits-builder/schemas/artifact";
import {
  readStoredPreference,
  writeStoredPreference,
} from "../../../lib/stored-preference.ts";
import { LIVE_TAB, MANUAL_TAB } from "../tab-follow.ts";
import type { PaneDocument } from "./pane-documents.ts";
import type { PluginTab } from "../screens/plugin-screens.tsx";

// The tabs that are not filed documents: open while what they show is there.
export const isSideTab = (id: string) => id === LIVE_TAB || id === MANUAL_TAB;

/** The tab that is open: a side tab while what it shows is there, else the chosen document. */
function selectTab(input: {
  side: string | null;
  liveApp: boolean;
  manual: boolean;
  selectedId: string | null;
}): string | null {
  const { side } = input;
  if (side === LIVE_TAB && input.liveApp) return LIVE_TAB;
  if (side === MANUAL_TAB && input.manual) return MANUAL_TAB;
  return input.selectedId;
}

/**
 * What the pane shows when nothing is chosen: the live app once the build has started, else the
 * filed document furthest along the project's flow, else nothing.
 */
export function defaultTab(
  liveApp: boolean,
  documents: readonly PaneDocument[],
): string | null {
  if (liveApp) return LIVE_TAB;
  return documents.at(-1)?.id ?? null;
}

/**
 * The pane's selection once the person's choice is read: theirs when they made one; else, after a
 * reload, the default, which the pane shows itself when it is the live app and asks the page to
 * open when it is a document, so the document is read like any the person picks.
 */
export function resolveSelection(
  chosenId: string | null,
  liveApp: boolean,
  documents: readonly PaneDocument[],
  remembered: string | null = null,
): { selectedId: string | null; documentToOpen: string | null } {
  if (chosenId !== null) return { selectedId: chosenId, documentToOpen: null };
  const id = remembered;
  if (id !== null && !isSideTab(id) && documents.some((item) => item.id === id))
    return { selectedId: null, documentToOpen: id };
  const fallback = defaultTab(liveApp, documents);
  return fallback === LIVE_TAB
    ? { selectedId: LIVE_TAB, documentToOpen: null }
    : { selectedId: null, documentToOpen: fallback };
}

/** Where the pane keeps the tab the person was on, per project, in this browser. */
export const paneTabKey = (projectId: string) => `sb.paneTab.${projectId}`;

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

function usePendingDocumentSync(
  pendingDocument: { id: string; token: object } | null,
  documentToOpen: string | null,
  selectedId: string | null,
  onSelect: (id: string) => void,
) {
  const sentDocumentToken = useRef<object | null>(null);
  useEffect(() => {
    if (
      pendingDocument !== null &&
      sentDocumentToken.current !== pendingDocument.token
    ) {
      sentDocumentToken.current = pendingDocument.token;
      if (pendingDocument.id !== selectedId) onSelect(pendingDocument.id);
      return;
    }
    if (documentToOpen !== null && documentToOpen !== selectedId) {
      onSelect(documentToOpen);
    }
  }, [pendingDocument, documentToOpen, selectedId, onSelect]);
}

function readMemory(key: string | null): string | null {
  return key === null ? null : readStoredPreference(key);
}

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

function resolveOpenTabChange(args: {
  openTab: { value: string };
  plugins: readonly PluginTab[];
  documents: readonly PaneDocument[];
  memory: { key: string | null; id: string | null };
  memoryKey: string | null;
  setHandledOpenTab: (tab: { value: string } | null) => void;
  setPluginTab: (tab: string | null) => void;
  setMemory: (next: { key: string | null; id: string | null }) => void;
  setTabToRemember: (next: { key: string | null; id: string } | null) => void;
  setSide: (side: string | null) => void;
  setPendingDocument: (next: { id: string; token: object } | null) => void;
}) {
  const { openTab, plugins, documents, memory, memoryKey } = args;
  const id = openTab.value;
  if (plugins.some((tab) => tab.value === id)) {
    args.setHandledOpenTab(openTab);
    args.setPluginTab(id);
  } else if (isSideTab(id) || documents.some((item) => item.id === id)) {
    args.setHandledOpenTab(openTab);
    args.setPluginTab(null);
    if (memory.id !== null) args.setMemory({ key: memoryKey, id: null });
    args.setTabToRemember({ key: memoryKey, id });
    args.setSide(isSideTab(id) ? id : null);
    args.setPendingDocument(isSideTab(id) ? null : { id, token: openTab });
  }
}

function buildChooseTab(args: {
  openTab: { value: string } | null;
  plugins: readonly PluginTab[];
  documents: readonly PaneDocument[];
  memoryKey: string | null;
  onSelect: (id: string) => void;
  setHandledOpenTab: (tab: { value: string } | null) => void;
  setPluginTab: (tab: string | null) => void;
  setMemory: React.Dispatch<
    React.SetStateAction<{ key: string | null; id: string | null }>
  >;
  setSide: (side: string | null) => void;
}) {
  return (id: string) => {
    args.setHandledOpenTab(args.openTab);
    if (args.plugins.some((tab) => tab.value === id))
      return args.setPluginTab(id);
    args.setPluginTab(null);
    if (args.memoryKey !== null) writeStoredPreference(args.memoryKey, id);
    args.setMemory((cur) => (cur.id === null ? cur : { ...cur, id: null }));
    args.setSide(isSideTab(id) ? id : null);
    if (!isSideTab(id) && args.documents.some((item) => item.id === id))
      args.onSelect(id);
  };
}

function syncPaneMemoryAndOpenTab(args: {
  paneArgs: PaneSelectionArgs;
  memoryKey: string | null;
  memory: { key: string | null; id: string | null };
  handledOpenTab: { value: string } | null;
  setMemory: (next: { key: string | null; id: string | null }) => void;
  setSide: (side: string | null) => void;
  setPluginTab: (tab: string | null) => void;
  setHandledOpenTab: (tab: { value: string } | null) => void;
  setPendingDocument: (next: { id: string; token: object } | null) => void;
  setTabToRemember: (next: { key: string | null; id: string } | null) => void;
}) {
  const { paneArgs, memoryKey, memory } = args;
  if (memory.key !== memoryKey) {
    args.setMemory({ key: memoryKey, id: readMemory(memoryKey) });
    args.setSide(null);
    args.setPluginTab(null);
    args.setPendingDocument(null);
    return;
  }
  const restorable = availableTab(memory.id, {
    liveApp: paneArgs.liveApp !== null,
    manual: paneArgs.manual !== null,
    documents: paneArgs.documents,
  });
  if (restorable !== null) {
    args.setMemory({ key: memoryKey, id: null });
    if (isSideTab(restorable)) args.setSide(restorable);
    else if (paneArgs.selectedId === null)
      args.setPendingDocument({ id: restorable, token: {} });
  }
  if (paneArgs.openTab !== null && paneArgs.openTab !== args.handledOpenTab) {
    resolveOpenTabChange({
      openTab: paneArgs.openTab,
      plugins: paneArgs.plugins,
      documents: paneArgs.documents,
      memory,
      memoryKey,
      setHandledOpenTab: args.setHandledOpenTab,
      setPluginTab: args.setPluginTab,
      setMemory: args.setMemory,
      setTabToRemember: args.setTabToRemember,
      setSide: args.setSide,
      setPendingDocument: args.setPendingDocument,
    });
  }
}

export function usePaneSelection(args: PaneSelectionArgs) {
  const memoryKey =
    args.projectId === undefined ? null : paneTabKey(args.projectId);
  const [memory, setMemory] = useState<{
    key: string | null;
    id: string | null;
  }>(() => ({ key: memoryKey, id: readMemory(memoryKey) }));
  const [side, setSide] = useState<string | null>(null);
  const [pluginTab, setPluginTab] = useState<string | null>(null);
  const [handledOpenTab, setHandledOpenTab] = useState<typeof args.openTab>(
    null,
  );
  const [pendingDocument, setPendingDocument] = useState<{
    id: string;
    token: object;
  } | null>(null);
  const [tabToRemember, setTabToRemember] = useState<{
    key: string | null;
    id: string;
  } | null>(null);

  syncPaneMemoryAndOpenTab({
    paneArgs: args,
    memoryKey,
    memory,
    handledOpenTab,
    setMemory,
    setSide,
    setPluginTab,
    setHandledOpenTab,
    setPendingDocument,
    setTabToRemember,
  });

  const chosenId = selectTab({
    side,
    liveApp: args.liveApp !== null,
    manual: args.manual !== null,
    selectedId: args.selectedId,
  });
  const { selectedId: tabId, documentToOpen } = resolveSelection(
    chosenId,
    args.liveApp !== null,
    args.documents,
    memory.id,
  );
  usePendingDocumentSync(
    pendingDocument,
    documentToOpen,
    args.selectedId,
    args.onSelect,
  );
  useEffect(() => {
    if (tabToRemember !== null && tabToRemember.key !== null)
      writeStoredPreference(tabToRemember.key, tabToRemember.id);
  }, [tabToRemember]);

  const choose = buildChooseTab({
    openTab: args.openTab,
    plugins: args.plugins,
    documents: args.documents,
    memoryKey,
    onSelect: args.onSelect,
    setHandledOpenTab,
    setPluginTab,
    setMemory,
    setSide,
  });
  const activePluginTab =
    pluginTab !== null && args.plugins.some((tab) => tab.value === pluginTab)
      ? pluginTab
      : null;
  return { tabId, openId: activePluginTab ?? tabId, choose };
}
