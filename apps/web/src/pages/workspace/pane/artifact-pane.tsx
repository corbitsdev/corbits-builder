import {
  useEffect,
  useEffectEvent,
  useRef,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { wording } from "../../../config.ts";
import { Panel, PanelContent, PanelPane, panelTabIds } from "@corbits/react-ui";
import { dockFade } from "../dock-fade.ts";
import { PluginPage } from "../screens/plugin-page.tsx";
import { InlineNote } from "../../../components/primitives.tsx";
import styles from "./artifact-pane.module.css";
import {
  DeliverableBody,
  type DeliverableSlots,
  type DeliverableState,
  fillsPane,
} from "./deliverable-block.tsx";
import type { ReadVersion } from "../documents/version-reading.ts";
import type { UserManual } from "@corbits-builder/schemas/artifact";
import type { PendingDocumentApproval } from "@corbits-builder/schemas/conversation";
import {
  pageComments,
  type ProjectComments,
} from "../documents/document-page.model.ts";
import { LIVE_TAB, MANUAL_TAB, USER_MANUAL_TAB } from "../tab-follow.ts";
import { documentLabel, type PaneDocument } from "./pane-documents.ts";
import type { PluginTab } from "../screens/plugin-screens.tsx";
import {
  documentFile,
  fileStem,
  manualArchiveFile,
  markdownFile,
  useFileGroup,
} from "../documents/pane-file.ts";
import { splitLeadingHeading } from "../documents/reading-selection.ts";
import { WrittenDocumentView } from "../documents/written-document.view.tsx";
import {
  availableTab,
  defaultTab,
  isSideTab,
  paneTabKey,
  resolveSelection,
  usePaneSelection,
} from "./pane-selection.ts";

export { availableTab, defaultTab, paneTabKey, resolveSelection };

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
  onApprove?: ((id: string, version: number) => Promise<void>) | undefined;
  dockApproval?:
    | Pick<PendingDocumentApproval, "artifactId" | "kind" | "version">
    | null
    | undefined;
  plugins?: readonly PluginTab[] | undefined;
};

export type ArtifactPaneProps = ArtifactPaneContent &
  ArtifactPaneSlots & {
    paneRef?: Ref<HTMLElement>;
    open: boolean;
  };

/**
 * The project view: one pane per file the project sidebar lists, the chosen one shown. Panes stay
 * mounted so a later editor can keep its place.
 */
type ArtifactPaneBodyProps = {
  props: ArtifactPaneProps;
  tabId: string | null;
  openId: string | null;
  onViewVersion: (id: string) => void;
};

const TAB_PREFIX = "workspace-document";
const NO_TAB = "";
const manualIds = panelTabIds(TAB_PREFIX, MANUAL_TAB);
const liveIds = panelTabIds(TAB_PREFIX, LIVE_TAB);
const FILL_PANE = styles.fill;

function ManualTabPane({
  projectTitle,
  manual,
  comments,
}: {
  projectTitle: string;
  manual: UserManual;
  comments: ProjectComments | undefined;
}) {
  const title = wording.documentTab.user_manual;
  const stem = fileStem(projectTitle, title);
  const files = useFileGroup(
    manualArchiveFile(stem, manual.markdown, manual.pictures, {
      name: title,
    }) ?? documentFile(markdownFile(stem, manual.markdown), { name: title }),
    true,
  );
  return (
    <WrittenDocumentView
      title={title}
      files={files}
      comments={
        comments &&
        pageComments(
          { ...comments, document: MANUAL_TAB },
          { title, version: 1 },
        )
      }
      body={{
        kind: "text",
        source: splitLeadingHeading(manual.markdown).body,
        images: new Map(Object.entries(manual.pictures)),
      }}
    />
  );
}

export function isDockPendingApproval(
  itemId: string,
  readVersion: number | null,
  dockApproval: ArtifactPaneContent["dockApproval"],
): boolean {
  if (dockApproval === null || dockApproval === undefined) return false;
  if (
    itemId !== dockApproval.kind &&
    itemId !== `${dockApproval.kind}:${dockApproval.artifactId}`
  ) {
    return false;
  }
  return readVersion === dockApproval.version;
}

function DocumentTabPane({
  item,
  current,
  state,
  projectTitle,
  onRetry,
  onReadVersion,
  comments,
  onApprove,
  dockApproval,
  onViewVersion,
  writtenDocument,
}: {
  item: PaneDocument;
  current: boolean;
  state: DeliverableState | undefined;
  projectTitle: string;
  onRetry: (() => void) | undefined;
  onReadVersion: ((version: number) => Promise<ReadVersion>) | undefined;
  comments: ProjectComments | undefined;
  onApprove: ((id: string, version: number) => Promise<void>) | undefined;
  dockApproval: ArtifactPaneContent["dockApproval"];
  onViewVersion: () => void;
  writtenDocument: DeliverableSlots["writtenDocument"];
}) {
  const ids = panelTabIds(TAB_PREFIX, item.id);
  const handledInDock = isDockPendingApproval(
    item.id,
    state?.status === "ready" ? state.document.version : null,
    dockApproval,
  );
  return (
    <PanelPane
      value={item.id}
      className={current && fillsPane(state) ? FILL_PANE : dockFade}
      id={ids.pane}
    >
      <DeliverableBody
        state={current ? state : undefined}
        fileName={{ project: projectTitle, document: documentLabel(item) }}
        {...(current && onRetry !== undefined ? { onRetry } : {})}
        {...(current && onReadVersion !== undefined ? { onReadVersion } : {})}
        {...(current && comments !== undefined
          ? { comments: { ...comments, document: item.id } }
          : {})}
        approval={
          current &&
          !handledInDock &&
          item.approval !== undefined &&
          onApprove !== undefined
            ? {
                ...item.approval,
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

function ArtifactPaneBody({
  props,
  tabId,
  openId,
  onViewVersion,
}: ArtifactPaneBodyProps) {
  const {
    documents,
    selectedId,
    state,
    projectTitle,
    onRetry,
    onReadVersion,
    comments,
    onApprove,
    dockApproval,
    writtenDocument,
    liveApp = null,
    manual = null,
    plugins = [],
    pluginPane,
  } = props;
  if (documents.length === 0 && openId === null) {
    return (
      <div className={styles.content}>
        <InlineNote>{wording.documentPane.empty}</InlineNote>
      </div>
    );
  }
  return (
    <PanelContent
      value={openId ?? NO_TAB}
      keepMounted
      className={styles.content}
    >
      <PanelPane value={NO_TAB} />
      {documents.map((item) => (
        <DocumentTabPane
          key={item.id}
          item={item}
          current={item.id === tabId && item.id === selectedId}
          state={state}
          projectTitle={projectTitle}
          onRetry={onRetry}
          onReadVersion={onReadVersion}
          comments={comments}
          onApprove={onApprove}
          dockApproval={dockApproval}
          onViewVersion={() => onViewVersion(item.id)}
          writtenDocument={writtenDocument}
        />
      ))}
      {liveApp !== null ? (
        <PanelPane value={LIVE_TAB} className={FILL_PANE} id={liveIds.pane}>
          {liveApp}
        </PanelPane>
      ) : null}
      {manual !== null &&
      !documents.some((item) => item.id === USER_MANUAL_TAB) ? (
        <PanelPane value={MANUAL_TAB} className={FILL_PANE} id={manualIds.pane}>
          <ManualTabPane
            projectTitle={projectTitle}
            manual={manual}
            comments={comments}
          />
        </PanelPane>
      ) : null}
      {plugins.map((tab) => (
        <PanelPane
          key={tab.value}
          value={tab.value}
          className={styles.surface}
          id={panelTabIds(TAB_PREFIX, tab.value).pane}
        >
          <PluginPage>{pluginPane(tab.pane)}</PluginPage>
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
    tabId !== null &&
    !isSideTab(tabId) &&
    openId === tabId &&
    selectedId === tabId
      ? documents.find((item) => item.id === tabId)
      : undefined;
  const lastShown = useRef<string | null | undefined>(undefined);
  const notifyShown = useEffectEvent((tab: string | null) => {
    onShownChange?.(tab);
  });
  const notifySeen = useEffectEvent((id: string) => {
    onSeen(id);
  });
  useEffect(() => {
    if (lastShown.current === openId) return;
    lastShown.current = openId;
    notifyShown(openId);
  }, [openId]);
  useEffect(() => {
    if (open && shown?.unread) notifySeen(shown.id);
  }, [open, shown?.id, shown?.unread]);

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
        onViewVersion={choose}
      />
    </Panel>
  );
}
