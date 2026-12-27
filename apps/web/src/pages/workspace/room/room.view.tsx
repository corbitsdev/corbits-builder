import {
  useImperativeHandle,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { ComposerWords } from "@corbits-builder/plugin-ui/screen-actions";
import { wording } from "../../../config.ts";
import { typingField } from "../../../components/composer/typing-field.ts";
import { useUnsent } from "../../../lib/unsent.ts";
import {
  ArtifactPane,
  type ArtifactPaneContent,
  type ArtifactPaneSlots,
} from "../pane/artifact-pane.tsx";
import { InBox, useBoxPorts } from "../prompt/box-ports.tsx";
import { PluginSpace } from "../screens/plugin-space.tsx";
import { ActionOnly } from "../screens/screen-question.tsx";
import { ProjectSidebarView } from "../sidebar/project-sidebar.view.tsx";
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
  useDockMetrics,
  useRoomSpaceState,
  type RoomSpaceDescriptor,
} from "./room-view-hooks.ts";
import {
  BackToChat,
  EmptyConversation,
  overlayCloseLabel,
  TabStatusControls,
} from "./room-view-parts.tsx";
import type { RoomDock } from "../prompt/prompt-box.types.ts";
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
};

export type RoomViewProps = RoomContent & RoomSlots;

function RoomOverlayLayers(args: {
  projectReady: boolean;
  projectOpen: boolean;
  documentGround: "grey" | "white";
  documentPane: ArtifactPaneContent;
  dockApproval: ArtifactPaneContent["dockApproval"];
  paneParts: ArtifactPaneSlots;
  paneRef: RefObject<HTMLElement | null>;
  onProjectFocusCapture: (event: FocusEvent<HTMLElement>) => void;
  onProjectBlurCapture: (event: FocusEvent<HTMLElement>) => void;
  sheetShown: boolean;
  keepWaitingActions: boolean;
  side: RoomSpaceDescriptor | null;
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
          onFocusCapture={args.onProjectFocusCapture}
          onBlurCapture={args.onProjectBlurCapture}
        >
          <ArtifactPane
            {...args.documentPane}
            dockApproval={args.dockApproval}
            {...args.paneParts}
            paneRef={args.paneRef}
            open={args.projectOpen}
          />
        </div>
      ) : null}
      {args.side !== null ? (
        args.sheetShown ? (
          <div className={styles.page} data-slot="room-space-sheet">
            <PluginSpace title={args.side.title} headingRef={args.headingRef}>
              {args.spaceScreen}
            </PluginSpace>
          </div>
        ) : args.keepWaitingActions ? (
          <div hidden data-slot="room-space-actions">
            <ActionOnly value>{args.spaceScreen}</ActionOnly>
          </div>
        ) : null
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
  let spaceAs: "space" | "card" | null = null;
  if (args.waiting?.kind === "screen")
    spaceAs = args.sheetShown ? "space" : "card";
  const spaceScreen =
    args.side === null ? null : (
      <InBox ports={args.ports} as={spaceAs}>
        {args.pluginSpace}
      </InBox>
    );
  return { askOverPage, actionOnly, card, spaceScreen };
}

function RoomConversationPane({
  conversation,
  topRightShown,
}: {
  conversation: RoomContent["conversation"];
  topRightShown: boolean;
}) {
  return (
    <section
      className={styles.conversationPane}
      aria-label={wording.conversation.project}
    >
      <div
        className={styles.conversation}
        data-top-right={topRightShown ? "" : undefined}
      >
        <RoomThread {...conversation.thread}>
          <EmptyConversation empty={conversation.empty} />
        </RoomThread>
      </div>
    </section>
  );
}

/** Follows the draft for what shows it, so a letter typed renders that and not the whole room. */
function WithDraft({
  dock,
  children,
}: {
  dock: RoomContent["dock"];
  children: (dock: RoomDock) => ReactNode;
}) {
  const [text] = useUnsent(dock.kind === "composer" ? dock.draftKey : "");
  return children(dock.kind === "composer" ? { ...dock, text } : dock);
}

function dockForCover(dock: RoomDock, covered: boolean): RoomDock {
  if (dock.kind !== "composer" || !covered) return dock;
  return { ...dock, suggestedReplies: [] };
}

export function RoomView(props: RoomViewProps) {
  const { title, layout, conversation, dock, sidebar, waiting, space } = props;
  const mainRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  useDockMetrics(mainRef, dockRef);
  const paneShown = layout.shownTab ?? props.documentPane.selectedId;
  const [chatUp, setChatUp] = useState(false);
  const [coverEpoch, setCoverEpoch] = useState(0);
  const [dismissedModalKey, setDismissedModalKey] = useState<string | null>(
    null,
  );
  const closeProject = () => {
    setCoverEpoch((count) => count + 1);
    layout.onCloseProject();
  };
  const activeModalSpace = space?.place === "modal" ? space : null;
  const modalDismissed =
    activeModalSpace !== null && dismissedModalKey === activeModalSpace.key;
  const hasModal =
    (props.modal !== undefined && props.modal !== null) ||
    (activeModalSpace !== null && !modalDismissed);
  const spaceState = useRoomSpaceState({
    space,
    modalDismissed,
    hasModal,
    projectOpen: layout.projectOpen,
    paneShown,
    closeProject,
    inputRef: dock.kind === "composer" ? dock.inputRef : null,
    paneRef: props.paneRef,
    chatUp,
  });
  const covered = spaceState.cover.kind !== "chat";
  const sheetShown = spaceState.cover.kind === "space";
  useImperativeHandle(props.spaceRef, () => ({
    opening: spaceState.opening,
    sheetShown,
  }));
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
    pluginSpace: props.pluginSpace,
    openSpace,
    ports,
  });
  const composerWords = (dock: RoomDock) =>
    dock.kind === "composer"
      ? {
          typed: dock.text,
          attached: dock.attachments.files.length > 0,
          clear: (sent: string) => {
            if (typingField(dock.inputRef.current)?.value === sent)
              dock.onTextChange("");
          },
        }
      : null;
  const closeSheet = () => {
    setCoverEpoch((count) => count + 1);
    spaceState.closeSheet();
  };
  const fullScreen = () => {
    setCoverEpoch((count) => count + 1);
    spaceState.fullScreen();
  };
  const topRightShown =
    layout.projectReady && !covered && props.topRight.length > 0;
  const chatStart = covered
    ? {
        saysWork: true,
        onFullScreen: fullScreen,
        onUpChange: setChatUp,
        sessionKey: `${spaceState.cover.kind}:${spaceState.side?.key ?? ""}:${String(coverEpoch)}`,
      }
    : { onUpChange: setChatUp };
  const showTabControls =
    layout.projectReady && props.topRight.length > 0 && !sheetShown;
  const closeLabel =
    spaceState.cover.kind === "chat"
      ? undefined
      : overlayCloseLabel({
          coverKind: spaceState.cover.kind,
          sideShows: spaceState.side?.shows,
          paneShown,
        });
  const closeButton =
    spaceState.cover.kind === "space" ? (
      <BackToChat label={closeLabel} onClose={closeSheet} />
    ) : spaceState.cover.kind === "project" ? (
      <BackToChat
        label={closeLabel}
        onClose={() => {
          spaceState.stopWriting();
          closeProject();
        }}
      />
    ) : null;
  const actions =
    showTabControls || closeButton !== null ? (
      <div
        className={styles.topActions}
        data-has-controls={showTabControls ? "" : undefined}
        data-has-close={closeButton !== null ? "" : undefined}
      >
        {showTabControls ? (
          <TabStatusControls
            tabStatus={props.topRight}
            className={styles.controls}
          />
        ) : null}
        {closeButton}
      </div>
    ) : undefined;
  const sidebarNode = <ProjectSidebarView {...sidebar} />;
  return (
    <StageView aria-label={wording.conversation.of(title)}>
      <RoomFrame
        sidebar={sidebarNode}
        actions={actions}
        rail={props.rail}
        modal={modalNode}
        modalTitle={activeModalSpace?.title}
        onDismissModal={dismissModal}
      >
        <div ref={mainRef} className={styles.main} data-slot="room-main">
          <RoomConversationPane
            conversation={conversation}
            topRightShown={topRightShown}
          />
          <RoomOverlayLayers
            projectReady={layout.projectReady}
            projectOpen={layout.projectOpen}
            documentGround={layout.documentGround}
            documentPane={props.documentPane}
            dockApproval={
              waiting?.kind === "approval" ? waiting.approval : null
            }
            paneParts={props.paneParts}
            paneRef={props.paneRef}
            onProjectFocusCapture={spaceState.onProjectFocusCapture}
            onProjectBlurCapture={spaceState.onProjectBlurCapture}
            sheetShown={sheetShown}
            keepWaitingActions={waiting?.kind === "screen"}
            side={spaceState.side}
            headingRef={spaceState.headingRef}
            spaceScreen={
              <WithDraft dock={dock}>
                {(drafted) => (
                  <ComposerWords value={composerWords(drafted)}>
                    {dockContent.spaceScreen}
                  </ComposerWords>
                )}
              </WithDraft>
            }
          />
          <div
            ref={dockRef}
            className={styles.dock}
            data-slot="room-dock"
            data-covered={covered ? "" : undefined}
          >
            <WithDraft dock={dock}>
              {(drafted) => (
                <RoomDockView
                  dock={dockForCover(drafted, covered)}
                  ports={ports}
                  waiting={dockContent.card}
                  actionOnly={dockContent.actionOnly}
                  cardAsk={dockContent.askOverPage}
                  chat={covered ? props.chat : undefined}
                  chatStart={chatStart}
                />
              )}
            </WithDraft>
          </div>
        </div>
      </RoomFrame>
    </StageView>
  );
}
