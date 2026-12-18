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
import type { UserManual } from "@corbits-builder/schemas/artifact";
import type { ProjectComments } from "../documents/document-page.model.ts";
import { LIVE_TAB, MANUAL_TAB } from "../tab-follow.ts";
import { documentLabel, type PaneDocument } from "./pane-documents.ts";
import type { PluginTab } from "../screens/plugin-screens.tsx";
import { splitLeadingHeading } from "../documents/reading-selection.ts";
import {
  WrittenDocumentView,
  type WrittenDocumentViewProps,
} from "../documents/written-document.view.tsx";
import {
  availableTab,
  defaultTab,
  isSideTab,
  paneTabKey,
  resolveSelection,
  usePaneSelection,
} from "./pane-selection.ts";

export { availableTab, defaultTab, paneTabKey, resolveSelection };

const TAB_PREFIX = "workspace-document";
const NO_TAB = "";
const manualIds = panelTabIds(TAB_PREFIX, MANUAL_TAB);
const liveIds = panelTabIds(TAB_PREFIX, LIVE_TAB);
const FILL_PANE = styles.fill;

/** The parts of the pane that read the server for themselves, which whoever draws the pane fills. */
export type ArtifactPaneSlots = DeliverableSlots & {
  liveApp?: ReactElement | null;
  pluginPane: (pane: PluginTab["pane"]) => ReactNode;
};

/** What the pane shows and what the person can do in it. */
export type ArtifactPaneContent = {
  projectId?: string | undefined;
  projectTitle: string;
  manual?: UserManual | null;
  openTab?: { value: string } | null;
  onShownChange?: (tab: string | null) => void;
  documents: readonly PaneDocument[];
  selectedId: string | null;
  state: DeliverableState | undefined;
  onSelect: (id: string) => void;
  onSeen: (id: string) => void;
  onRetry?: (() => void) | undefined;
  onReadVersion?: (version: number) => Promise<ReadVersion>;
  comments?: ProjectComments | undefined;
  updating?: boolean | undefined;
  onApprove?: ((id: string, version: number) => Promise<void>) | undefined;
  plugins?: readonly PluginTab[] | undefined;
};

export type ArtifactPaneProps = ArtifactPaneContent &
  ArtifactPaneSlots & {
    paneRef?: Ref<HTMLElement>;
    open: boolean;
  };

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

function DocumentTabPane({
  item,
  current,
  state,
  projectTitle,
  changesOpen,
  onToggleChanges,
  onRetry,
  onReadVersion,
  comments,
  updating,
  onApprove,
  onViewVersion,
  writtenDocument,
}: {
  item: PaneDocument;
  current: boolean;
  state: DeliverableState | undefined;
  projectTitle: string;
  changesOpen: boolean;
  onToggleChanges: () => void;
  onRetry: (() => void) | undefined;
  onReadVersion: ((version: number) => Promise<ReadVersion>) | undefined;
  comments: ProjectComments | undefined;
  updating: boolean;
  onApprove: ((id: string, version: number) => Promise<void>) | undefined;
  onViewVersion: () => void;
  writtenDocument: DeliverableSlots["writtenDocument"];
}) {
  const ids = panelTabIds(TAB_PREFIX, item.id);
  return (
    <PanelPane
      value={item.id}
      {...(current && fillsPane(state) ? { className: FILL_PANE } : {})}
      id={ids.pane}
    >
      <DeliverableBody
        state={current ? state : undefined}
        fileName={{ project: projectTitle, document: documentLabel(item) }}
        changesOpen={current && changesOpen}
        onToggleChanges={onToggleChanges}
        {...(current && onRetry !== undefined ? { onRetry } : {})}
        {...(current && onReadVersion !== undefined ? { onReadVersion } : {})}
        {...(current && comments !== undefined
          ? { comments: { ...comments, document: item.id } }
          : {})}
        updating={current && updating}
        approval={
          current && item.approval !== undefined && onApprove !== undefined
            ? {
                approvedVersion: item.approval.approvedVersion,
                approvedAt: item.approval.approvedAt,
                approve: (version) => onApprove(item.id, version),
              }
            : undefined
        }
        {...(current ? { onViewVersion } : {})}
        writtenDocument={writtenDocument}
      />
    </PanelPane>
  );
}

/**
 * The project view: one pane per file the project sidebar lists, the chosen one shown. Panes stay
 * mounted so a later editor can keep its place.
 */
type ArtifactPaneBodyProps = {
  props: ArtifactPaneProps;
  tabId: string | null;
  openId: string | null;
  changesFor: string | null;
  onToggleChanges: (id: string) => void;
  onViewVersion: (id: string) => void;
};

function ArtifactPaneBody({
  props,
  tabId,
  openId,
  changesFor,
  onToggleChanges,
  onViewVersion,
}: ArtifactPaneBodyProps) {
  const {
    documents,
    state,
    projectTitle,
    onRetry,
    onReadVersion,
    comments,
    updating = false,
    onApprove,
    writtenDocument,
    liveApp = null,
    manual = null,
    plugins = [],
    pluginPane,
  } = props;
  if (documents.length === 0 && openId === null) {
    return (
      <div className={styles.content}>
        <div className={styles.empty}>
          <FileText size={28} aria-hidden="true" />
          <h2>{wording.documentPane.emptyTitle}</h2>
          <p>{wording.documentPane.emptyLead}</p>
        </div>
      </div>
    );
  }
  return (
    <PanelContent
      value={openId ?? NO_TAB}
      keepMounted
      className={styles.content}
    >
      {documents.map((item) => (
        <DocumentTabPane
          key={item.id}
          item={item}
          current={item.id === tabId}
          state={state}
          projectTitle={projectTitle}
          changesOpen={changesFor === item.id}
          onToggleChanges={() => onToggleChanges(item.id)}
          onRetry={onRetry}
          onReadVersion={onReadVersion}
          comments={comments}
          updating={updating}
          onApprove={onApprove}
          onViewVersion={() => onViewVersion(item.id)}
          writtenDocument={writtenDocument}
        />
      ))}
      {liveApp !== null ? (
        <PanelPane value={LIVE_TAB} className={FILL_PANE} id={liveIds.pane}>
          {liveApp}
        </PanelPane>
      ) : null}
      {manual !== null ? (
        <PanelPane value={MANUAL_TAB} className={FILL_PANE} id={manualIds.pane}>
          <WrittenDocumentView {...manualPage(manual)} />
        </PanelPane>
      ) : null}
      {plugins.map((tab) => (
        <PanelPane
          key={tab.value}
          value={tab.value}
          id={panelTabIds(TAB_PREFIX, tab.value).pane}
        >
          {pluginPane(tab.pane)}
        </PanelPane>
      ))}
    </PanelContent>
  );
}

export function ArtifactPane(props: ArtifactPaneProps) {
  const {
    projectId,
    manual = null,
    openTab = null,
    onShownChange,
    liveApp = null,
    documents,
    selectedId,
    onSelect,
    onSeen,
    paneRef,
    open,
    plugins = [],
  } = props;
  const [changesFor, setChangesFor] = useState<string | null>(null);
  const { tabId, openId, choose } = usePaneSelection({
    projectId,
    manual,
    openTab,
    liveApp,
    documents,
    selectedId,
    onSelect,
    plugins,
  });
  const shown =
    !(tabId !== null && isSideTab(tabId)) && openId === tabId
      ? documents.find((item) => item.id === selectedId)
      : undefined;
  const lastShown = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (lastShown.current === openId) return;
    lastShown.current = openId;
    onShownChange?.(openId);
  }, [openId, onShownChange]);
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
      <ArtifactPaneBody
        props={props}
        tabId={tabId}
        openId={openId}
        changesFor={changesFor}
        onToggleChanges={(id) =>
          setChangesFor((cur) => (cur === id ? null : id))
        }
        onViewVersion={choose}
      />
    </Panel>
  );
}
