import { FileText } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { wording } from "../../../config.ts";
import { Panel, PanelContent, PanelPane, panelTabIds } from "@corbits/react-ui";
import styles from "./artifact-pane.module.css";
import {
  DeliverableBody,
  type DeliverableSlots,
  type DeliverableState,
  fillsPane,
} from "./deliverable-block.tsx";
import type { ReadVersion } from "../documents/version-reading.ts";
import type { DesignPart } from "../design/design-preview.view.tsx";
import {
  conceptOfTab,
  conceptTab,
  type DesignConcept,
} from "../design/design-concept.ts";
import type { UserManual } from "@corbits-builder/schemas/artifact";
import type { PreviewDevice } from "../design/device-preview.tsx";
import type { ProjectComments } from "../documents/document-page.model.ts";
import {
  readStoredPreference,
  writeStoredPreference,
} from "../../../stored-preference.ts";
import { LIVE_TAB, MANUAL_TAB, MOCKUP_TAB } from "../tab-follow.ts";
import { documentViews, type PaneDocument } from "./pane-documents.ts";
import type { ApproachChoice } from "../documents/approach-choice.ts";
import type { PluginTab } from "../screens/plugin-screens.tsx";
import { splitLeadingHeading } from "../documents/reading-selection.ts";
import {
  WrittenDocumentView,
  type WrittenDocumentViewProps,
} from "../documents/written-document.view.tsx";

const TAB_PREFIX = "workspace-document";
// No pane carries this value, so the body shows none while no tab is selected yet.
const NO_TAB = "";
const manualIds = panelTabIds(TAB_PREFIX, MANUAL_TAB);
// The tabs that are not filed documents: open while what they show is there.
const isSideOnly = (id: string) => id === LIVE_TAB || id === MANUAL_TAB;
const isSideTab = (id: string) =>
  isSideOnly(id) || conceptOfTab(id) !== undefined;

const liveIds = panelTabIds(TAB_PREFIX, LIVE_TAB);

// A pane whose page fills it edge to edge: the app, a mockup, or a spreadsheet.
const FILL_PANE = styles.fill;

/** The parts of the pane that read the hub for themselves, which whoever draws the pane fills. */
export type ArtifactPaneSlots = DeliverableSlots & {
  /** Once there is an app, filed or being built, or a build plan for one, a tab for it. */
  liveApp?: ReactElement | null;
  /** One concept's mockup, at the device the pane keeps for the concepts. */
  conceptMockup: (
    concept: DesignConcept,
    frame: {
      device: PreviewDevice;
      onDevice: (device: PreviewDevice) => void;
    },
  ) => ReactNode;
  /** A plugin's own screen, in its tab. */
  pluginPane: (pane: PluginTab["pane"]) => ReactNode;
};

/** What the pane shows and what the person can do in it. */
export type ArtifactPaneContent = {
  /** Names the browser's memory of the tab the person was on; without it the pane remembers nothing. */
  projectId?: string | undefined;
  /** Names the files the panes download and share. */
  projectTitle: string;
  /** The app's user manual with its pictures, in its own tab once the coder has written it. */
  manual?: UserManual | null;
  /** The design concepts the person compares, a tab each, until one is picked. */
  concepts: readonly DesignConcept[];
  /** The tab the room asks for, from the conversation or the sidebar; a new object asks again. */
  openTab?: { value: string } | null;
  /** Hears which tab the pane shows, so the room can mark it. */
  onShownChange?: (tab: string | null) => void;
  /** The filed documents, a pane each. */
  documents: readonly PaneDocument[];
  /** The document the pane reads, by its id. */
  selectedId: string | null;
  /** How the read of that document stands. */
  state: DeliverableState | undefined;
  onSelect: (id: string) => void;
  /** The person has the document open, so its current version is no longer unread. */
  onSeen: (id: string) => void;
  onRetry?: (() => void) | undefined;
  onReadVersion?: (version: number) => Promise<ReadVersion>;
  /** The person's comment drafts on the project's written documents. */
  comments?: ProjectComments | undefined;
  /** The person's pick of a filed approach, and how to make it; choosing is absent on an archived project. */
  approachChoice?: ApproachChoice;
  /** Approves a document at the version read, by its tab; absent on an archived project. */
  onApprove?: ((id: string, version: number) => Promise<void>) | undefined;
  plugins?: readonly PluginTab[] | undefined;
};

export type ArtifactPaneProps = ArtifactPaneContent &
  ArtifactPaneSlots & {
    /** The pane itself, for whoever moves focus to it. */
    paneRef?: Ref<HTMLElement>;
    /** The pane is in view; a closed one waits hidden, so nothing in it is being read. */
    open: boolean;
  };

/** The tab that is open: a side tab while what it shows is there, else the chosen document. */
function selectTab(input: {
  side: string | null;
  conceptShown: boolean;
  liveApp: boolean;
  manual: boolean;
  selectedId: string | null;
  designPart: DesignPart;
}): string | null {
  const { side } = input;
  if (input.conceptShown) return side;
  if (side === LIVE_TAB && input.liveApp) return LIVE_TAB;
  if (side === MANUAL_TAB && input.manual) return MANUAL_TAB;
  if (input.selectedId === "design" && input.designPart === "mockup")
    return MOCKUP_TAB;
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
  // The document the person was on at their last visit, once it is here, beats the default.
  const id = remembered === MOCKUP_TAB ? "design" : remembered;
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
    concepts: readonly string[];
    documents: readonly PaneDocument[];
  },
): string | null {
  if (id === null) return null;
  if (id === LIVE_TAB) return have.liveApp ? id : null;
  if (id === MANUAL_TAB) return have.manual ? id : null;
  const concept = conceptOfTab(id);
  if (concept !== undefined) return have.concepts.includes(concept) ? id : null;
  const document = id === MOCKUP_TAB ? "design" : id;
  return have.documents.some((item) => item.id === document) ? id : null;
}

/** The app's manual as a written page: no versions to pick, its pictures where it places them. */
function manualPage(manual: UserManual): WrittenDocumentViewProps {
  return {
    title: wording.documentTab.user_manual,
    files: [],
    body: {
      kind: "text",
      source: splitLeadingHeading(manual.markdown).body,
      images: new Map(Object.entries(manual.pictures)),
    },
  };
}

function usePaneSelection({
  projectId,
  manual,
  concepts,
  openTab,
  liveApp,
  documents,
  selectedId,
  onSelect,
  plugins,
}: {
  projectId: string | undefined;
  manual: UserManual | null;
  concepts: readonly DesignConcept[];
  openTab: { value: string } | null;
  liveApp: ReactElement | null;
  documents: readonly PaneDocument[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  plugins: readonly PluginTab[];
}) {
  const firstConcept = concepts[0]?.label;
  // The tab the person was on at their last visit to this project, until it is shown again or they
  // choose another; the pane's own jumps to new work wait for that.
  let memoryKey: string | null = null;
  if (projectId !== undefined) memoryKey = paneTabKey(projectId);
  const [memory, setMemory] = useState<{
    key: string | null;
    id: string | null;
  }>(() => {
    let stored: string | null = null;
    if (memoryKey !== null) stored = readStoredPreference(memoryKey);
    return { key: memoryKey, id: stored };
  });
  const [side, setSide] = useState<string | null>(() => {
    if (firstConcept !== undefined && memory.id === null) {
      return conceptTab(firstConcept);
    }
    return null;
  });
  const [pluginTab, setPluginTab] = useState<string | null>(null);
  const [designPart, setDesignPart] = useState<DesignPart>("mockup");
  const [handledOpenTab, setHandledOpenTab] = useState<typeof openTab>(null);
  const [prevConceptsStarted, setPrevConceptsStarted] = useState(
    firstConcept !== undefined,
  );
  const [pendingDocument, setPendingDocument] = useState<{
    id: string;
    token: object;
  } | null>(null);
  const [tabToRemember, setTabToRemember] = useState<{
    key: string | null;
    id: string;
  } | null>(() => {
    if (firstConcept !== undefined && memory.id === null) {
      return { key: memoryKey, id: conceptTab(firstConcept) };
    }
    return null;
  });

  if (memory.key !== memoryKey) {
    let stored: string | null = null;
    if (memoryKey !== null) stored = readStoredPreference(memoryKey);
    setMemory({ key: memoryKey, id: stored });
    setSide(null);
    setPluginTab(null);
    setPendingDocument(null);
    setPrevConceptsStarted(false);
  } else {
    const conceptsStarted = firstConcept !== undefined;
    if (prevConceptsStarted !== conceptsStarted) {
      setPrevConceptsStarted(conceptsStarted);
      if (firstConcept !== undefined && memory.id === null) {
        const tab = conceptTab(firstConcept);
        setSide(tab);
        setTabToRemember({ key: memoryKey, id: tab });
      }
    }

    const restorable = availableTab(memory.id, {
      liveApp: liveApp !== null,
      manual: manual !== null,
      concepts: concepts.map((concept) => concept.label),
      documents,
    });
    if (restorable !== null) {
      setMemory({ key: memoryKey, id: null });
      if (isSideTab(restorable)) {
        setSide(restorable);
      } else {
        if (restorable === MOCKUP_TAB) setDesignPart("mockup");
        if (selectedId === null) {
          let docId = restorable;
          if (restorable === MOCKUP_TAB) docId = "design";
          setPendingDocument({ id: docId, token: {} });
        }
      }
    }

    if (openTab !== null && openTab !== handledOpenTab) {
      const id = openTab.value;
      if (plugins.some((tab) => tab.value === id)) {
        setHandledOpenTab(openTab);
        setPluginTab(id);
      } else if (isSideTab(id)) {
        setHandledOpenTab(openTab);
        setPluginTab(null);
        if (memory.id !== null) setMemory({ key: memoryKey, id: null });
        setTabToRemember({ key: memoryKey, id });
        setSide(id);
        setPendingDocument(null);
      } else {
        let docId = id;
        if (id === MOCKUP_TAB) docId = "design";
        if (documents.some((item) => item.id === docId)) {
          setHandledOpenTab(openTab);
          setPluginTab(null);
          if (memory.id !== null) setMemory({ key: memoryKey, id: null });
          setTabToRemember({ key: memoryKey, id });
          setSide(null);
          if (id === MOCKUP_TAB) setDesignPart("mockup");
          else if (id === "design") setDesignPart("plan");
          setPendingDocument({ id: docId, token: openTab });
        }
      }
    }
  }

  let sideConcept: string | undefined;
  if (side !== null) sideConcept = conceptOfTab(side);
  const conceptShown = concepts.some(
    (concept) => concept.label === sideConcept,
  );
  const chosenId = selectTab({
    side,
    conceptShown,
    liveApp: liveApp !== null,
    manual: manual !== null,
    selectedId,
    designPart,
  });
  const { selectedId: tabId, documentToOpen } = resolveSelection(
    chosenId,
    liveApp !== null,
    documents,
    memory.id,
  );
  // A document is chosen through the page, which reads it; the live app the pane shows itself.
  const sentDocumentToken = useRef<object | null>(null);
  useEffect(() => {
    if (
      pendingDocument !== null &&
      sentDocumentToken.current !== pendingDocument.token
    ) {
      sentDocumentToken.current = pendingDocument.token;
      if (pendingDocument.id !== selectedId) {
        onSelect(pendingDocument.id);
      }
      return;
    }
    if (documentToOpen !== null && documentToOpen !== selectedId) {
      onSelect(documentToOpen);
    }
  }, [pendingDocument, documentToOpen, selectedId, onSelect]);
  useEffect(() => {
    if (tabToRemember === null || tabToRemember.key === null) return;
    writeStoredPreference(tabToRemember.key, tabToRemember.id);
  }, [tabToRemember]);

  const choose = (id: string) => {
    setHandledOpenTab(openTab);
    if (plugins.some((tab) => tab.value === id)) {
      setPluginTab(id);
      return;
    }
    setPluginTab(null);
    if (memoryKey !== null) writeStoredPreference(memoryKey, id);
    setMemory((current) => {
      if (current.id === null) return current;
      return { ...current, id: null };
    });
    if (isSideTab(id)) {
      setSide(id);
      return;
    }
    setSide(null);
    if (id === MOCKUP_TAB) setDesignPart("mockup");
    else if (id === "design") setDesignPart("plan");
    let docId = id;
    if (id === MOCKUP_TAB) docId = "design";
    if (documents.some((item) => item.id === docId)) {
      onSelect(docId);
    }
  };
  let activePluginTab: string | null = null;
  if (pluginTab !== null && plugins.some((tab) => tab.value === pluginTab)) {
    activePluginTab = pluginTab;
  }
  let openId = tabId;
  if (activePluginTab !== null) openId = activePluginTab;

  return { tabId, openId, conceptShown, choose };
}

/**
 * The project view: one pane per file the project sidebar lists, the chosen one shown. Panes stay
 * mounted so a later editor can keep its place.
 */
export function ArtifactPane({
  projectId,
  projectTitle,
  manual = null,
  concepts,
  openTab = null,
  onShownChange,
  liveApp = null,
  conceptMockup,
  pluginPane,
  documents,
  selectedId,
  state,
  onSelect,
  onSeen,
  paneRef,
  open,
  onRetry,
  onReadVersion,
  comments,
  approachChoice,
  onApprove,
  tweakPanel,
  plugins = [],
  writtenDocument,
}: ArtifactPaneProps) {
  const [conceptDevice, setConceptDevice] = useState<PreviewDevice>("desktop");
  // The document whose comparison with an earlier version is open.
  const [changesFor, setChangesFor] = useState<string | null>(null);
  const { tabId, openId, conceptShown, choose } = usePaneSelection({
    projectId,
    manual,
    concepts,
    openTab,
    liveApp,
    documents,
    selectedId,
    onSelect,
    plugins,
  });
  // The document on show: none while a tab that is not a filed document is open.
  let shown: PaneDocument | undefined;
  if (
    !(tabId !== null && isSideOnly(tabId)) &&
    !conceptShown &&
    openId === tabId
  ) {
    shown = documents.find((item) => item.id === selectedId);
  }
  const lastShown = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (lastShown.current === openId) return;
    lastShown.current = openId;
    onShownChange?.(openId);
  }, [openId, onShownChange]);
  const outputs = documents.length > 0 || concepts.length > 0;
  useEffect(() => {
    if (open && shown?.unread) onSeen(shown.id);
  }, [open, shown?.id, shown?.unread, onSeen]);
  return (
    <Panel
      ref={paneRef}
      className={styles.pane}
      data-slot="artifact-pane"
      aria-label={wording.documentPane.label}
    >
      {!outputs && openId === null ? (
        <div className={styles.content}>
          <div className={styles.empty}>
            <FileText size={28} aria-hidden="true" />
            <h2>{wording.documentPane.emptyTitle}</h2>
            <p>{wording.documentPane.emptyLead}</p>
          </div>
        </div>
      ) : (
        <PanelContent
          value={openId ?? NO_TAB}
          keepMounted
          className={styles.content}
        >
          {documents.flatMap((item) =>
            documentViews(item).map((view) => {
              const ids = panelTabIds(TAB_PREFIX, view.value);
              const current = view.value === tabId;
              return (
                <PanelPane
                  key={view.value}
                  value={view.value}
                  {...(view.part === "mockup" ||
                  (current && fillsPane(state, view.part))
                    ? { className: FILL_PANE }
                    : {})}
                  id={ids.pane}
                >
                  <DeliverableBody
                    state={current ? state : undefined}
                    {...(view.part === undefined
                      ? {}
                      : { designPart: view.part })}
                    fileName={{ project: projectTitle, document: view.label }}
                    changesOpen={current && changesFor === item.id}
                    onToggleChanges={() =>
                      setChangesFor((open) =>
                        open === item.id ? null : item.id,
                      )
                    }
                    {...(current && onRetry !== undefined ? { onRetry } : {})}
                    {...(current && onReadVersion !== undefined
                      ? { onReadVersion }
                      : {})}
                    {...(current && comments !== undefined
                      ? { comments: { ...comments, document: item.id } }
                      : {})}
                    {...(current && approachChoice !== undefined
                      ? { approachChoice }
                      : {})}
                    approval={
                      current &&
                      item.approval !== undefined &&
                      onApprove !== undefined
                        ? {
                            approvedVersion: item.approval.approvedVersion,
                            approvedAt: item.approval.approvedAt,
                            approve: (version) => onApprove(item.id, version),
                          }
                        : undefined
                    }
                    {...(current
                      ? { onViewVersion: () => choose(view.value) }
                      : {})}
                    tweakPanel={tweakPanel}
                    writtenDocument={writtenDocument}
                  />
                </PanelPane>
              );
            }),
          )}
          {liveApp !== null ? (
            <PanelPane value={LIVE_TAB} className={FILL_PANE} id={liveIds.pane}>
              {liveApp}
            </PanelPane>
          ) : null}
          {concepts.map((concept) => {
            const ids = panelTabIds(TAB_PREFIX, conceptTab(concept.label));
            return (
              <PanelPane
                key={concept.label}
                value={conceptTab(concept.label)}
                className={FILL_PANE}
                id={ids.pane}
              >
                {conceptMockup(concept, {
                  device: conceptDevice,
                  onDevice: setConceptDevice,
                })}
              </PanelPane>
            );
          })}
          {manual !== null ? (
            <PanelPane
              value={MANUAL_TAB}
              className={FILL_PANE}
              id={manualIds.pane}
            >
              <WrittenDocumentView {...manualPage(manual)} />
            </PanelPane>
          ) : null}
          {plugins.map((tab) => {
            const ids = panelTabIds(TAB_PREFIX, tab.value);
            return (
              <PanelPane key={tab.value} value={tab.value} id={ids.pane}>
                {pluginPane(tab.pane)}
              </PanelPane>
            );
          })}
        </PanelContent>
      )}
    </Panel>
  );
}
