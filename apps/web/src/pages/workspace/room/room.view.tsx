import { useRef, useState, type ReactNode, type RefObject } from "react";
import { wording } from "../../../config.ts";
import {
  ArtifactPane,
  type ArtifactPaneContent,
  type ArtifactPaneSlots,
} from "../pane/artifact-pane.tsx";
import { InBox, useBoxPorts } from "../prompt/box-ports.tsx";
import { SpaceScreen } from "../screens/plugin-screens.tsx";
import { PluginSpace } from "../screens/plugin-space.tsx";
import { ActionOnly } from "../screens/screen-question.tsx";
import {
  ProjectSidebarView,
  type ProjectSidebarViewProps,
} from "../sidebar/project-sidebar.view.tsx";
import {
  decides,
  RoomDockView,
  waitingCard,
  type BoxWaiting,
} from "../prompt/prompt-box.view.tsx";
import { RoomFrame } from "./room-frame.tsx";
import { StageView } from "./stage-view.tsx";
import { RoomThread } from "../chat/transcript.tsx";
import {
  resolveStickyCache,
  useDockMetrics,
  useRoomSpaceState,
  type RoomSpaceDescriptor,
  type StickyCache,
} from "./room-view-hooks.ts";
import {
  BackToChat,
  EmptyConversation,
  openingFrom,
  TabStatusControls,
  type TabStatus,
} from "./room-view-parts.tsx";
import type { RoomContent } from "./room.types.ts";
import styles from "./index.module.css";

export type { RoomContent };
export type { TabStatus } from "./room-view-parts.tsx";

export type RoomSlots = {
  paneParts: ArtifactPaneSlots;
  pluginSpace: ReactNode;
  chat?: ReactNode;
  rail?: ReactNode;
  modal?: ReactNode;
  onDismissModal?: (() => void) | undefined;
  projectMenu?: ProjectSidebarViewProps["menu"];
};

export type RoomViewProps = RoomContent & RoomSlots;

function RoomOverlayLayers(args: {
  projectReady: boolean;
  projectOpen: boolean;
  documentGround: "grey" | "white";
  closeProject: () => void;
  topRight: readonly TabStatus[];
  documentPane: ArtifactPaneContent;
  paneParts: ArtifactPaneSlots;
  paneRef: RefObject<HTMLElement | null>;
  onShownChange: (tab: string | null) => void;
  sheetShown: boolean;
  side: RoomSpaceDescriptor | null;
  stickyUpdating: boolean;
  closeSheet: () => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
  spaceScreen: ReactNode;
}) {
  return (
    <>
      {args.projectReady ? (
        <div
          className={styles.page}
          data-slot="room-project"
          data-ground={args.documentGround}
          hidden={!args.projectOpen}
        >
          <BackToChat onClose={args.closeProject} />
          {args.projectOpen ? (
            <TabStatusControls
              tabStatus={args.topRight}
              className={styles.pageControls}
            />
          ) : null}
          <ArtifactPane
            {...args.documentPane}
            onShownChange={(tab) => {
              args.onShownChange(tab);
              args.documentPane.onShownChange?.(tab);
            }}
            {...args.paneParts}
            paneRef={args.paneRef}
            open={args.projectOpen}
          />
        </div>
      ) : null}
      {args.sheetShown && args.side !== null ? (
        <div
          className={styles.page}
          data-slot="room-space-sheet"
          data-updating={args.stickyUpdating ? "" : undefined}
        >
          <BackToChat onClose={args.closeSheet} />
          {args.stickyUpdating ? (
            <div
              className={styles.stickyBanner}
              data-slot="sticky-updating"
              role="status"
            >
              {wording.room.stickyUpdating}
            </div>
          ) : null}
          <PluginSpace title={args.side.title} headingRef={args.headingRef}>
            {args.spaceScreen}
          </PluginSpace>
        </div>
      ) : null}
    </>
  );
}

function resolveRoomDockContent(args: {
  sheetShown: boolean;
  modalShown: boolean;
  projectShown: boolean;
  waitedOnShown: boolean;
  waiting: BoxWaiting | null;
  space: RoomSpaceDescriptor | null;
  side: RoomSpaceDescriptor | null;
  pluginSpace: ReactNode;
  openSpace: () => void;
  ports: ReturnType<typeof useBoxPorts>;
}) {
  const askOverPage =
    args.projectShown && args.waitedOnShown && decides(args.waiting)
      ? args.waiting.title
      : null;
  const actionOnly = askOverPage !== null;
  const boxSpace =
    args.space?.place === "box" ? (
      <ActionOnly value={actionOnly}>{args.pluginSpace}</ActionOnly>
    ) : null;
  const card =
    (args.sheetShown || args.modalShown) && args.waiting?.kind === "screen"
      ? undefined
      : waitingCard(args.waiting, args.openSpace, boxSpace);
  const spaceScreen =
    args.side === null ? null : (
      <InBox
        ports={args.ports}
        as={args.waiting?.kind === "screen" ? "space" : null}
      >
        {args.pluginSpace}
      </InBox>
    );
  return { askOverPage, actionOnly, card, spaceScreen };
}

function RoomConversationPane({
  conversation,
  entriesShown,
}: {
  conversation: RoomContent["conversation"];
  entriesShown: boolean;
}) {
  return (
    <section
      className={styles.conversationPane}
      aria-label={wording.conversation.project}
    >
      <div
        className={styles.conversation}
        data-entries={entriesShown ? "" : undefined}
      >
        <RoomThread {...conversation.thread}>
          <EmptyConversation empty={conversation.empty} />
        </RoomThread>
      </div>
    </section>
  );
}

function dockForCover(
  dock: RoomContent["dock"],
  covered: boolean,
): RoomContent["dock"] {
  if (!covered || dock.kind !== "composer") return dock;
  return { ...dock, suggestedReplies: [] };
}

export function RoomView(props: RoomViewProps) {
  const { title, layout, conversation, dock, sidebar, waiting, space } = props;
  const mainRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  useDockMetrics(mainRef, dockRef);
  const [paneShown, setPaneShown] = useState<string | null>(null);
  const [chatUp, setChatUp] = useState(false);
  const [dismissedModalKey, setDismissedModalKey] = useState<string | null>(
    null,
  );
  const activeModalSpace = space?.place === "modal" ? space : null;
  if (
    dismissedModalKey !== null &&
    (activeModalSpace === null || activeModalSpace.key !== dismissedModalKey)
  ) {
    setDismissedModalKey(null);
  }
  const modalDismissed =
    activeModalSpace !== null && dismissedModalKey === activeModalSpace.key;
  const hasModal =
    (props.modal !== undefined && props.modal !== null) ||
    (activeModalSpace !== null && !modalDismissed);
  const spaceState = useRoomSpaceState({
    space,
    working: props.working ?? false,
    stickyFeedbackKey: props.stickyFeedbackKey ?? null,
    onClearStickyFeedback: props.onClearStickyFeedback,
    modalDismissed,
    hasModal,
    projectOpen: layout.projectOpen,
    paneShown,
    closeProject: layout.onCloseProject,
    inputRef: dock.kind === "composer" ? dock.inputRef : null,
    paneRef: props.paneRef,
    chatUp,
  });
  const [stickyCached, setStickyCached] =
    useState<StickyCache<ReactNode>>(null);
  const stickyKey = spaceState.side?.key ?? null;
  const nextStickyCache = resolveStickyCache({
    current: stickyCached,
    space,
    node: props.pluginSpace,
    stickyUpdating: spaceState.stickyUpdating,
    stickyKey,
  });
  if (nextStickyCache !== stickyCached) {
    setStickyCached(nextStickyCache);
  }
  const effectivePluginSpace =
    spaceState.stickyUpdating &&
    nextStickyCache !== null &&
    nextStickyCache.key === stickyKey
      ? nextStickyCache.node
      : props.pluginSpace;
  const covered = spaceState.cover.kind !== "chat";
  const sheetShown = spaceState.cover.kind === "space";
  const ports = useBoxPorts();
  const modalNode =
    props.modal ??
    (activeModalSpace !== null && !modalDismissed ? (
      <InBox ports={ports} as={null}>
        {props.pluginSpace}
      </InBox>
    ) : undefined);
  const modalShown = modalNode !== undefined && modalNode !== null;
  const dismissModal =
    activeModalSpace !== null && !modalDismissed
      ? () => {
          setDismissedModalKey(activeModalSpace.key);
        }
      : props.onDismissModal;
  const openSpace = () => {
    if (activeModalSpace !== null) {
      setDismissedModalKey(null);
      return;
    }
    spaceState.openSpace();
  };
  const dockContent = resolveRoomDockContent({
    sheetShown,
    modalShown,
    projectShown: spaceState.cover.kind === "project",
    waitedOnShown: layout.waitedOnShown,
    waiting,
    space,
    side: spaceState.side,
    pluginSpace: effectivePluginSpace,
    openSpace,
    ports,
  });
  const entriesShown =
    layout.projectReady && !covered && props.topRight.length > 0;
  const chatStart = covered
    ? {
        saysWork: true,
        onFullScreen: spaceState.fullScreen,
        onUpChange: setChatUp,
      }
    : { onUpChange: setChatUp };
  const actions = entriesShown ? (
    <TabStatusControls tabStatus={props.topRight} className={styles.controls} />
  ) : undefined;
  const sidebarNode = (
    <ProjectSidebarView
      {...openingFrom(sidebar, spaceState.opening)}
      menu={props.projectMenu}
    />
  );
  const railNode =
    props.rail ??
    (props.railTab === undefined ? undefined : (
      <SpaceScreen {...props.railTab.pane} />
    ));
  return (
    <StageView aria-label={wording.conversation.of(title)}>
      <RoomFrame
        sidebar={sidebarNode}
        actions={actions}
        rail={railNode}
        modal={modalNode}
        modalTitle={activeModalSpace?.title}
        onDismissModal={dismissModal}
      >
        <div ref={mainRef} className={styles.main} data-slot="room-main">
          <RoomConversationPane
            conversation={conversation}
            entriesShown={entriesShown}
          />
          <RoomOverlayLayers
            projectReady={layout.projectReady}
            projectOpen={layout.projectOpen}
            documentGround={layout.documentGround}
            closeProject={layout.onCloseProject}
            topRight={props.topRight}
            documentPane={props.documentPane}
            paneParts={props.paneParts}
            paneRef={props.paneRef}
            onShownChange={setPaneShown}
            sheetShown={sheetShown}
            side={spaceState.side}
            stickyUpdating={spaceState.stickyUpdating}
            closeSheet={() => {
              setStickyCached(null);
              spaceState.closeSheet();
            }}
            headingRef={spaceState.headingRef}
            spaceScreen={dockContent.spaceScreen}
          />
          <div
            ref={dockRef}
            className={styles.dock}
            data-slot="room-dock"
            data-covered={covered ? "" : undefined}
          >
            <RoomDockView
              dock={dockForCover(dock, covered)}
              ports={ports}
              waiting={dockContent.card}
              actionOnly={dockContent.actionOnly}
              cardAsk={dockContent.askOverPage}
              chat={covered ? props.chat : undefined}
              chatStart={chatStart}
            />
          </div>
        </div>
      </RoomFrame>
    </StageView>
  );
}
