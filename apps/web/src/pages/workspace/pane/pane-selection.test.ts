import { beforeEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LIVE_TAB, MANUAL_TAB, USER_MANUAL_TAB } from "../tab-follow.ts";
import type { PaneDocument } from "./pane-documents.ts";
import type { PluginTab } from "../screens/plugin-screens.tsx";
import {
  availableTab,
  paneTabKey,
  projectOpenKey,
  readProjectOpen,
  resolveActivePaneTab,
  resolveProjectOpen,
  resolveSelection,
  syncPaneSelection,
  usePaneSelection,
  writeProjectOpen,
  type PaneSyncRefs,
  type PaneTabState,
} from "./pane-selection.ts";

const doc = (id: string, title = id): PaneDocument => ({
  id,
  title,
  status: "Draft v1",
  approved: false,
  unread: false,
});

const brief = doc("problem_brief", "Problem brief");
const requirements = doc("product_requirements", "Product requirements");
const plan = doc("build_plan", "Build plan");
const liveElement = createElement("div");

function renderSelection(args: Parameters<typeof usePaneSelection>[0]) {
  let result: ReturnType<typeof usePaneSelection> | undefined;
  function Probe() {
    result = usePaneSelection(args);
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  if (result === undefined) throw new Error("usePaneSelection did not render");
  return result;
}

describe("pane-selection", () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    storage.clear();
    Object.defineProperty(globalThis, "localStorage", {
      value: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storage.set(key, value);
        },
        removeItem: (key: string) => {
          storage.delete(key);
        },
      },
      configurable: true,
    });
  });

  test("restores remembered document tab on reload even after initial selectedId fallback without clobbering localStorage", () => {
    const key = paneTabKey("proj-1");
    storage.set(key, brief.id);
    const refs: PaneSyncRefs = { lastOpenTab: null, restoredFor: null };
    const selected: string[] = [];
    const onSelect = (id: string) => selected.push(id);

    // Before documents arrive: nothing opens and localStorage stays intact.
    const emptyArgs = {
      projectId: "proj-1",
      manual: null,
      openTab: null,
      liveApp: null,
      documents: [] as readonly PaneDocument[],
      selectedId: null,
      onSelect,
      plugins: [] as readonly PluginTab[],
    };
    const emptyView = renderSelection(emptyArgs);
    syncPaneSelection(refs, emptyArgs, null);
    expect(emptyView.openId).toBeNull();
    expect(selected).toEqual([]);
    expect(storage.get(key)).toBe(brief.id);

    // Documents arrive with usePaneDocuments already falling back to the last document.
    const loadedArgs = {
      ...emptyArgs,
      documents: [brief, requirements, plan],
      selectedId: plan.id,
    };
    syncPaneSelection(refs, loadedArgs, null);
    expect(selected).toEqual([brief.id]);
    expect(storage.get(key)).toBe(brief.id);

    // After restore completes, subsequent newly-filed documents are followed without fighting back.
    const nextDoc = doc("design", "Design");
    const followedArgs = {
      ...loadedArgs,
      documents: [brief, requirements, plan, nextDoc],
      selectedId: nextDoc.id,
    };
    const followedView = renderSelection(followedArgs);
    syncPaneSelection(refs, followedArgs, null);
    expect(followedView.tabId).toBe(nextDoc.id);
    expect(followedView.openId).toBe(nextDoc.id);
    expect(selected).toEqual([brief.id]);
  });

  test("restores remembered side tabs once available and lets explicit openTab override and persist", () => {
    const key = paneTabKey("proj-side");
    storage.set(key, LIVE_TAB);
    const refs: PaneSyncRefs = { lastOpenTab: null, restoredFor: null };
    const selected: string[] = [];
    const baseArgs = {
      projectId: "proj-side",
      manual: null,
      openTab: null,
      liveApp: null,
      documents: [brief, requirements],
      selectedId: requirements.id,
      onSelect: (id: string) => selected.push(id),
      plugins: [] as readonly PluginTab[],
    };

    // Before liveApp loads: falls back to selectedId without clobbering saved LIVE_TAB.
    const waiting = renderSelection(baseArgs);
    syncPaneSelection(refs, baseArgs, null);
    expect(waiting.tabId).toBe(requirements.id);
    expect(storage.get(key)).toBe(LIVE_TAB);

    // Once liveApp arrives: restores LIVE_TAB cleanly.
    const withLive = { ...baseArgs, liveApp: liveElement };
    const liveView = renderSelection(withLive);
    syncPaneSelection(refs, withLive, null);
    expect(liveView.tabId).toBe(LIVE_TAB);
    expect(liveView.openId).toBe(LIVE_TAB);

    // Explicit openTab to a document overrides LIVE_TAB, persists to localStorage, and selects it.
    const openBrief = { ...withLive, openTab: { value: brief.id } };
    syncPaneSelection(refs, openBrief, null);
    expect(storage.get(key)).toBe(brief.id);
    expect(selected).toEqual([brief.id]);

    // Switching to MANUAL_TAB persists MANUAL_TAB without calling onSelect.
    const openManual = {
      ...withLive,
      manual: { markdown: "# Manual", pictures: {} },
      selectedId: brief.id,
      openTab: { value: MANUAL_TAB },
    };
    const manualView = renderSelection(openManual);
    syncPaneSelection(refs, openManual, null);
    expect(manualView.tabId).toBe(MANUAL_TAB);
    expect(storage.get(key)).toBe(MANUAL_TAB);
    expect(selected).toEqual([brief.id]);
  });

  test("restores per-project tab memory on project switch without bleeding across projects", () => {
    const keyA = paneTabKey("proj-a");
    const keyB = paneTabKey("proj-b");
    storage.set(keyA, brief.id);
    storage.set(keyB, requirements.id);
    const refs: PaneSyncRefs = { lastOpenTab: null, restoredFor: null };
    const selectedA: string[] = [];
    const selectedB: string[] = [];

    syncPaneSelection(
      refs,
      {
        projectId: "proj-a",
        manual: null,
        openTab: null,
        liveApp: null,
        documents: [brief, requirements],
        selectedId: requirements.id,
        onSelect: (id) => selectedA.push(id),
        plugins: [],
      },
      null,
    );
    expect(selectedA).toEqual([brief.id]);

    syncPaneSelection(
      refs,
      {
        projectId: "proj-b",
        manual: null,
        openTab: null,
        liveApp: null,
        documents: [brief, requirements],
        selectedId: brief.id,
        onSelect: (id) => selectedB.push(id),
        plugins: [],
      },
      null,
    );
    expect(selectedB).toEqual([requirements.id]);
    expect(storage.get(keyA)).toBe(brief.id);
    expect(storage.get(keyB)).toBe(requirements.id);
  });

  test("persists and restores per-project pane open state without bleeding or auto-opening archived projects", () => {
    // Brand-new project with no stored state starts cleanly in chat.
    expect(readProjectOpen("proj-new")).toBe(false);
    expect(resolveProjectOpen(null, "proj-new", false)).toBe(false);

    // Corrupted storage value defaults safely to closed.
    storage.set(projectOpenKey("proj-bad"), "true");
    expect(resolveProjectOpen(null, "proj-bad", false)).toBe(false);

    // Opening a document persists open state and restores on reload.
    writeProjectOpen("proj-open", true);
    expect(storage.get(projectOpenKey("proj-open"))).toBe("open");
    expect(readProjectOpen("proj-open")).toBe(true);
    expect(resolveProjectOpen(null, "proj-open", false)).toBe(true);

    // Switching projects ignores stale local state from the previous project.
    expect(
      resolveProjectOpen(
        { projectId: "proj-open", open: true },
        "proj-new",
        false,
      ),
    ).toBe(false);
    expect(
      resolveProjectOpen(
        { projectId: "proj-new", open: false },
        "proj-open",
        false,
      ),
    ).toBe(true);

    // Closing persists closed state and stays closed on reload.
    writeProjectOpen("proj-open", false);
    expect(storage.get(projectOpenKey("proj-open"))).toBe("closed");
    expect(resolveProjectOpen(null, "proj-open", false)).toBe(false);

    // Archived projects never auto-open from storage on reload, though explicit local open still works.
    writeProjectOpen("proj-archived", true);
    expect(resolveProjectOpen(null, "proj-archived", true)).toBe(false);
    expect(
      resolveProjectOpen(
        { projectId: "proj-archived", open: true },
        "proj-archived",
        true,
      ),
    ).toBe(true);
  });

  test("resolves explicit document openTab immediately without waiting for selectedId to catch up", () => {
    const view = renderSelection({
      projectId: "proj-doc",
      manual: null,
      openTab: { value: brief.id },
      liveApp: liveElement,
      documents: [brief, requirements],
      selectedId: requirements.id,
      onSelect: () => undefined,
      plugins: [],
    });
    expect(view.tabId).toBe(brief.id);
    expect(view.openId).toBe(brief.id);
  });

  test("falls back to remembered side or document tab when an explicit plugin tab is removed", () => {
    const key = paneTabKey("proj-plugin-removed");
    storage.set(key, LIVE_TAB);
    const sideFallback = renderSelection({
      projectId: "proj-plugin-removed",
      manual: null,
      openTab: { value: "removed-plugin:tab" },
      liveApp: liveElement,
      documents: [brief, requirements],
      selectedId: requirements.id,
      onSelect: () => undefined,
      plugins: [],
    });
    expect(sideFallback.tabId).toBe(LIVE_TAB);
    expect(sideFallback.openId).toBe(LIVE_TAB);

    storage.set(key, brief.id);
    const docFallback = renderSelection({
      projectId: "proj-plugin-removed",
      manual: null,
      openTab: { value: "removed-plugin:tab" },
      liveApp: null,
      documents: [brief, requirements],
      selectedId: null,
      onSelect: () => undefined,
      plugins: [],
    });
    expect(docFallback.tabId).toBeNull();
    expect(docFallback.openId).toBeNull();
    const selected: string[] = [];
    const refs: PaneSyncRefs = { lastOpenTab: null, restoredFor: null };
    syncPaneSelection(
      refs,
      {
        projectId: "proj-plugin-removed",
        manual: null,
        openTab: { value: "removed-plugin:tab" },
        liveApp: null,
        documents: [brief, requirements],
        selectedId: null,
        onSelect: (id) => selected.push(id),
        plugins: [],
      },
      brief.id,
    );
    expect(selected).toEqual([brief.id]);
  });

  test("migrates saved MANUAL_TAB in storage to user_manual on reload", () => {
    const manualDoc = doc(USER_MANUAL_TAB, "User manual");
    const key = paneTabKey("proj-manual-cutover");

    expect(
      availableTab(MANUAL_TAB, {
        liveApp: true,
        manual: false,
        documents: [brief, manualDoc],
      }),
    ).toBe(USER_MANUAL_TAB);
    expect(
      resolveSelection(null, true, [brief, manualDoc], MANUAL_TAB),
    ).toEqual({
      selectedId: null,
      documentToOpen: USER_MANUAL_TAB,
    });

    // Reloading with stale MANUAL_TAB in storage selects user_manual and updates storage.
    storage.set(key, MANUAL_TAB);
    const reloadRefs: PaneSyncRefs = { lastOpenTab: null, restoredFor: null };
    const reloadSelected: string[] = [];
    syncPaneSelection(
      reloadRefs,
      {
        projectId: "proj-manual-cutover",
        manual: null,
        openTab: null,
        liveApp: liveElement,
        documents: [brief, manualDoc],
        selectedId: brief.id,
        onSelect: (id) => reloadSelected.push(id),
        plugins: [],
      },
      null,
    );
    expect(reloadSelected).toEqual([USER_MANUAL_TAB]);
    expect(storage.get(key)).toBe(USER_MANUAL_TAB);
  });

  test("expires live MANUAL_TAB on user_manual filing so later newly-filed documents auto-follow cleanly", () => {
    const manualDoc = doc(USER_MANUAL_TAB, "User manual");
    const approvalDoc = doc("approval_package", "Approval package");
    const projectId = "proj-manual-follow";
    const key = paneTabKey(projectId);
    const refs: PaneSyncRefs = { lastOpenTab: null, restoredFor: null };
    const selected: string[] = [];
    const paneTab: PaneTabState = {
      projectId,
      value: MANUAL_TAB,
      filedCount: null,
    };

    // Person opens the live manual preview before user_manual is filed.
    const activeBefore = resolveActivePaneTab(paneTab, projectId, 0, false);
    expect(activeBefore).toBe(paneTab);
    const beforeArgs = {
      projectId,
      manual: { markdown: "# Manual", pictures: {} },
      openTab: activeBefore,
      liveApp: liveElement,
      documents: [brief] as readonly PaneDocument[],
      selectedId: brief.id,
      onSelect: (id: string) => selected.push(id),
      plugins: [] as readonly PluginTab[],
    };
    expect(renderSelection(beforeArgs).openId).toBe(MANUAL_TAB);
    syncPaneSelection(refs, beforeArgs, null);
    expect(storage.get(key)).toBe(MANUAL_TAB);
    expect(selected).toEqual([]);

    // user_manual is filed and usePaneDocuments already followed it: MANUAL_TAB expires and saves user_manual.
    const activeAtCutover = resolveActivePaneTab(paneTab, projectId, 1, true);
    expect(activeAtCutover).toBeNull();
    const cutoverArgs = {
      ...beforeArgs,
      manual: null,
      openTab: activeAtCutover,
      documents: [brief, manualDoc] as readonly PaneDocument[],
      selectedId: USER_MANUAL_TAB,
    };
    const cutoverView = renderSelection(cutoverArgs);
    expect(cutoverView.tabId).toBe(USER_MANUAL_TAB);
    expect(cutoverView.openId).toBe(USER_MANUAL_TAB);
    syncPaneSelection(refs, cutoverArgs, null);
    expect(storage.get(key)).toBe(USER_MANUAL_TAB);
    expect(selected).toEqual([]);

    // A later document is filed: the pane follows it cleanly instead of snapping back to user_manual.
    const activeAfterNext = resolveActivePaneTab(paneTab, projectId, 2, true);
    expect(activeAfterNext).toBeNull();
    const nextDocArgs = {
      ...cutoverArgs,
      openTab: activeAfterNext,
      documents: [brief, manualDoc, approvalDoc] as readonly PaneDocument[],
      selectedId: approvalDoc.id,
    };
    const nextDocView = renderSelection(nextDocArgs);
    expect(nextDocView.tabId).toBe(approvalDoc.id);
    expect(nextDocView.openId).toBe(approvalDoc.id);
    syncPaneSelection(refs, nextDocArgs, null);
    expect(selected).toEqual([]);
  });
});
