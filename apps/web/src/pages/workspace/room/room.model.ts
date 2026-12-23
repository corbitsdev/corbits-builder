import { useRef, useState } from "react";
import {
  showsScreen,
  type ConversationQuestion,
  type QuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import { toast } from "sonner";
import { stopRun } from "../../../api/activity.ts";
import { approveDocument } from "../../../api/artifacts.ts";
import { wording } from "../../../config.ts";
import { humanFaultWithCode } from "../../../lib/human-fault.ts";
import type { AnswerOptions } from "../screens/questions-model.ts";
import type { EnableAiDialogProps } from "../../model-setup.model.ts";
import type { ProjectMenuHost } from "../../project-menu.model.ts";
import { useAppPreview } from "../app/app-preview.model.ts";
import { usePaneDocuments } from "../pane/pane-documents.model.ts";
import {
  isSideTab,
  resolveActivePaneTab,
  resolveProjectOpen,
  writeProjectOpen,
  type PaneTabState,
  type ProjectOpenState,
} from "../pane/pane-selection.ts";
import { useDelivery } from "../prompt/delivery.model.ts";
import { useCommentDrafts, usePromptBox } from "../prompt/prompt-box.model.ts";
import { roomDock } from "../prompt/room-dock.ts";
import type { RoomSession } from "../room-session.ts";
import type { SpaceScreenProps } from "../screens/plugin-screens.tsx";
import type { AnswerOutcome } from "../screens/question-outcome.tsx";
import { MANUAL_TAB, USER_MANUAL_TAB } from "../tab-follow.ts";
import { useProjectSidebar } from "../sidebar/project-sidebar.model.ts";
import { useProjectFolderRow } from "./project-folder-row.model.ts";
import { useFolderRetry, useProjectRestore } from "./project-restore.model.ts";
import { useNotificationOffer } from "../prompt/notification-offer.model.ts";
import { useRoomConversation } from "./room-conversation.model.ts";
import type { ReadyRoomProps } from "./room-gate.model.ts";
import {
  buildDocumentPane,
  buildRoomLayout,
  buildRoomThread,
  buildTopRight,
  resolveEmptyConversation,
  screenShowsTab,
} from "./room-view-builders.ts";
import type { RoomContent, RoomSpaceHandle } from "./room.types.ts";
import { useScreenSupplies } from "./screen-supplies.model.ts";

/** Whether the current non-screen question has been temporarily set aside so the person can chat normally. */
export function isQuestionSetAside(
  openQuestion: ConversationQuestion | undefined,
  setAsideQuestionId: string | null,
): boolean {
  return (
    openQuestion !== undefined &&
    !showsScreen(openQuestion) &&
    setAsideQuestionId === openQuestion.questionId
  );
}

function useSpaceBridge() {
  const spaceRef = useRef<RoomSpaceHandle | null>(null);
  return {
    spaceRef,
    opening: (tab: string) => {
      spaceRef.current?.opening(tab);
    },
    isSheetShown: () => spaceRef.current?.sheetShown === true,
  };
}

/**
 * Reloads after a failed approval as well: the server refuses a version that is no longer the
 * latest, and only a fresh read moves the card and the reader to the version that can be approved.
 */
export async function settleApproval(args: {
  approve: () => Promise<unknown>;
  reload: () => Promise<void>;
  onApproved: () => void;
  onFailed: (cause: unknown) => Promise<void>;
}): Promise<void> {
  try {
    await args.approve();
  } catch (cause) {
    await args.onFailed(cause);
    try {
      await args.reload();
    } catch {
      // The approval error toast is already shown; a failed refresh must not escape the click handler.
    }
    return;
  }
  try {
    await args.reload();
  } catch (cause) {
    await args.onFailed(cause);
    return;
  }
  args.onApproved();
}

function useDocumentApproval(args: {
  projectId: string;
  reload: () => Promise<void>;
  closeProject: () => void;
  onChanged: () => void;
}) {
  const { projectId, reload, closeProject, onChanged } = args;
  const [approving, setApproving] = useState(false);
  const inFlightRef = useRef(false);
  const approveArtifact = async (artifactId: string, version: number) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setApproving(true);
    try {
      await settleApproval({
        approve: () => approveDocument(projectId, artifactId, version),
        reload,
        onApproved: () => {
          closeProject();
          onChanged();
        },
        onFailed: async (cause) => {
          toast.error(
            await humanFaultWithCode(cause, wording.documentApproval.failed),
          );
        },
      });
    } finally {
      inFlightRef.current = false;
      setApproving(false);
    }
  };
  return { approving, approveArtifact };
}

function useRoomDocumentsAndDelivery(args: {
  props: ReadyRoomProps;
  conv: ReturnType<typeof useRoomConversation>;
  docs: ReturnType<typeof usePaneDocuments>;
  openProject: (tab: string) => void;
  setProjectOpen: (open: boolean) => void;
  isSheetShown: () => boolean;
}) {
  const { props, conv, docs, openProject, setProjectOpen, isSheetShown } = args;
  const {
    projectId,
    onChanged,
    runTenantId,
    artifacts,
    plan,
    conversation,
    refetchProject,
  } = props;
  const restore = useProjectRestore({ projectId, refetchProject, onChanged });
  const folderRetry = useFolderRetry(refetchProject);
  const screenData = useScreenSupplies({
    projectId,
    archived: conv.archived,
    runTenantId,
    artifacts,
    plan,
    screenQuestion: conv.screenQuestion,
    questions: conv.questions,
    shownDocuments: docs.shownDocuments,
    openDocument: openProject,
    drafted: conv.composer.text.trim().length > 0,
    reload: conv.reload,
  });
  const answerScreen = async (
    questionId: string,
    given: QuestionAnswer,
    options?: AnswerOptions,
  ) => {
    const currentScreen =
      conv.screenQuestion !== undefined &&
      questionId === conv.screenQuestion.questionId
        ? conv.screenQuestion
        : undefined;
    const isCurrent = currentScreen !== undefined;
    const accepted = conv.screenDecides && isCurrent && "output" in given;
    const isCancel = options?.cancel === true;
    const isFeedback = "reply" in given && !isCancel;
    const requestedChanges = conv.screenDecides && isCurrent && isFeedback;
    const reviewVisible = isSheetShown();
    const targetTab =
      requestedChanges && reviewVisible
        ? screenShowsTab(conv.screenAsks?.shows, docs.paneDocuments)
        : null;
    const sent = await conv.answer(questionId, given, options);
    if (sent && accepted) setProjectOpen(false);
    else if (sent && targetTab !== null) openProject(targetTab);
    return sent;
  };
  const [setAsideQuestionId, setSetAsideQuestionId] = useState<string | null>(
    null,
  );
  const questionSetAside = isQuestionSetAside(
    conv.openQuestion,
    setAsideQuestionId,
  );
  const onSetAsideQuestion = () => {
    if (conv.openQuestion !== undefined && !showsScreen(conv.openQuestion))
      setSetAsideQuestionId(conv.openQuestion.questionId);
  };
  const onRestoreQuestion = () => setSetAsideQuestionId(null);
  const { deliver, send } = useDelivery({
    composer: conv.composer,
    question: {
      openQuestion: questionSetAside ? undefined : conv.openQuestion,
      answer: answerScreen,
    },
  });
  const hasFiledManual = docs.paneDocuments.some(
    (item) => item.id === USER_MANUAL_TAB,
  );
  const { liveApp, userManual } = useAppPreview({
    projectId,
    conversationSeq: conversation.seq,
    hasFiledManual,
  });
  return {
    restore,
    folderRetry,
    docs,
    answerScreen,
    deliver,
    send,
    questionSetAside,
    onSetAsideQuestion,
    onRestoreQuestion,
    screenData,
    liveApp,
    userManual,
  };
}

function useRoomWorkspace(args: {
  props: ReadyRoomProps;
  conv: ReturnType<typeof useRoomConversation>;
  docs: ReturnType<typeof usePaneDocuments>;
  approval: ReturnType<typeof useDocumentApproval>;
  openProject: (tab: string) => void;
  setProjectOpen: (open: boolean) => void;
  shownTab: string | null;
  projectOpen: boolean;
  isSheetShown: () => boolean;
}) {
  const { props, conv, approval, openProject, shownTab, projectOpen } = args;
  const base = useRoomDocumentsAndDelivery(args);
  const nothingYet =
    base.docs.paneDeliverables.length === 0 && base.liveApp === null;
  const projectShown = projectOpen && !nothingYet;
  const session: RoomSession = {
    projectId: props.projectId,
    archived: conv.archived,
    projectOpen: projectShown,
    shown: projectShown ? shownTab : null,
    openTab: openProject,
    send: (message) => void base.deliver(message),
    reload: conv.reload,
  };
  const commentDrafts = useCommentDrafts(session, {
    sending: conv.phase.busy,
    mail: (message, clearBox) =>
      conv.screenDecides
        ? base.deliver(message, clearBox)
        : conv.composer.mail(message, clearBox),
  });
  const promptBox = usePromptBox(session, {
    openQuestion: conv.openQuestion,
    questionSetAside: base.questionSetAside,
    onSetAsideQuestion: base.onSetAsideQuestion,
    onRestoreQuestion: base.onRestoreQuestion,
    onAnswer: base.answerScreen,
    pendingDocumentApproval: conv.pendingDocumentApproval,
    onApproveArtifact: approval.approveArtifact,
    approvingDocument: approval.approving,
    sending: conv.composer.sending,
    plan: props.plan.steps,
    screens: props.plan.screens.filter((screen) =>
      Boolean(base.screenData.screenOf(screen)?.placement.promptBox),
    ),
    screenOf: base.screenData.screenOf,
    supplies: base.screenData.supplies,
    projectValues: base.screenData.projectValues,
    act: base.screenData.act,
    thinking: conv.phase.thinking,
    documents: base.docs.paneDeliverables,
    seen: base.docs.seen,
    hasApp: base.liveApp !== null,
  });
  const folder = useProjectFolderRow(props);
  const notificationOffer = useNotificationOffer();
  const { sidebar, projectMenu } = useProjectSidebar(session, {
    title: props.projectTitle,
    project: props.menuProject,
    onProjectChanged: props.onChanged,
    onProjectError: props.onProjectError,
    onNewProject: props.onNewProject,
    plan: props.plan.steps,
    documents: base.docs.paneDocuments,
    appShown: base.liveApp !== null,
    manualShown: base.userManual !== null,
    waitsOn: base.screenData.waitsOn,
    pluginTabs: base.screenData.pluginScreens.tabs,
  });
  return {
    ...base,
    nothingYet,
    projectShown,
    commentDrafts,
    promptBox,
    folder,
    notificationOffer,
    sidebar,
    projectMenu,
  };
}

function assembleRoomDock(args: {
  props: ReadyRoomProps;
  conv: ReturnType<typeof useRoomConversation>;
  ws: ReturnType<typeof useRoomWorkspace>;
  setEnablingAi: (open: boolean) => void;
}) {
  const { props, conv, ws } = args;
  const planRunning = props.plan.steps.some((step) =>
    "steps" in step
      ? step.steps.some((child) => child.state === "running")
      : step.state === "running",
  );
  const canStop =
    !conv.archived &&
    (conv.runId !== null ||
      conv.phase.streaming ||
      conv.phase.thinking ||
      planRunning);
  const onStop = canStop
    ? () => {
        void (async () => {
          try {
            await stopRun(props.projectId, "coordinator");
          } catch (cause) {
            toast.error(
              await humanFaultWithCode(cause, wording.message.notSent),
            );
          } finally {
            conv.reload();
          }
        })();
      }
    : undefined;
  const { appFolder } = props;
  return roomDock({
    archived: conv.archived,
    restore: ws.restore,
    folderMissing:
      appFolder === undefined || appFolder.available
        ? null
        : { path: appFolder.path, ...ws.folderRetry },
    providerMissing: props.providerMissing,
    phase: conv.phase,
    composer: {
      box: conv.composer.box,
      onSend: ws.send,
      ...(onStop === undefined ? {} : { onStop }),
      conversationFault: conv.conversationError,
      ...(conv.conversationErrorCode === undefined
        ? {}
        : { conversationFaultCode: conv.conversationErrorCode }),
      onRetryConversation: () =>
        void ws.deliver(wording.promptBox.status.tryAgainMessage),
      onEnableAi: () => args.setEnablingAi(true),
      suggestedReplies: conv.replies,
      onReply: (reply) => void ws.deliver(reply),
      questionOpen: conv.openQuestion !== undefined && !ws.questionSetAside,
      screenReply: conv.screenAsks?.reply,
      nothingFiled: ws.nothingYet,
      promptBox: ws.promptBox,
      comments: ws.commentDrafts.box,
      folder: ws.folder,
      // A person who has written nothing yet does not know what they would hear about.
      notificationOffer:
        conv.shownTurns.length === 0 ? null : ws.notificationOffer,
    },
  });
}

function assembleRoomView(args: {
  props: ReadyRoomProps;
  conv: ReturnType<typeof useRoomConversation>;
  ws: ReturnType<typeof useRoomWorkspace>;
  paneTab: { value: string } | null;
  shownTab: string | null;
  setShownTab: (tab: string | null) => void;
  setProjectOpen: (open: boolean) => void;
  setEnablingAi: (open: boolean) => void;
  openProject: (tab: string) => void;
}): Omit<RoomContent, "paneRef" | "spaceRef"> {
  const { props, conv, ws, paneTab, shownTab, openProject } = args;
  const rawSpace = ws.promptBox.space;
  const space =
    rawSpace === null
      ? null
      : {
          ...rawSpace,
          shows:
            rawSpace.shows === null
              ? null
              : (screenShowsTab(rawSpace.shows, ws.docs.paneDocuments) ??
                rawSpace.shows),
        };
  return {
    title: props.projectTitle,
    layout: buildRoomLayout({
      nothingYet: ws.nothingYet,
      projectShown: ws.projectShown,
      waitsOn: ws.screenData.waitsOn,
      shownTab,
      onCloseProject: () => args.setProjectOpen(false),
    }),
    conversation: {
      thread: buildRoomThread({
        shownTurns: conv.shownTurns,
        thinking: conv.phase.thinking,
        paneDeliverables: ws.docs.paneDeliverables,
        onOpenDocument: openProject,
        sentId: conv.sentId,
        questions: conv.questions,
        projectValues: ws.screenData.projectValues,
        screenOf: ws.screenData.screenOf,
        screenSupplies: ws.screenData.supplies,
      }),
      empty: resolveEmptyConversation(
        conv.archived,
        conv.shownTurns,
        conv.phase.thinking,
      ),
    },
    dock: assembleRoomDock(args),
    sidebar: ws.sidebar,
    waiting: ws.promptBox.waiting,
    space,
    documentPane: buildDocumentPane({
      projectId: props.projectId,
      projectTitle: props.projectTitle,
      archived: conv.archived,
      userManual: ws.userManual,
      paneTab,
      onShownChange: args.setShownTab,
      paneDocuments: ws.docs.paneDocuments,
      selected: ws.docs.selected,
      selectedState: ws.docs.selectedState,
      chooseDocument: ws.docs.chooseDocument,
      retryDocument: ws.docs.retryDocument,
      markDocumentSeen: ws.docs.markDocumentSeen,
      comments: ws.commentDrafts.comments,
      approveRead: ws.docs.approveRead,
      plugins: ws.screenData.pluginScreens.tabs,
    }),
    topRight: buildTopRight(ws.screenData.pluginScreens.tabs, openProject),
  };
}

/** The room with its first read in hand: everything here works on decoupled Core-native queries. */
export function useRoom(props: ReadyRoomProps): {
  view: RoomContent;
  /** The project's own menu, opened from its name in the sidebar; null until the list has it. */
  projectMenu: ProjectMenuHost | null;
  enableAi: EnableAiDialogProps;
  /** The app the build plan builds, once one is filed. */
  liveApp: { projectId: string } | null;
  /** The screen the plugin space shows; null while none waits. */
  spaceScreen: SpaceScreenProps | null;
  questionOutcomes: ReadonlyMap<string, AnswerOutcome>;
} {
  const archived = props.status === "archived";
  const [paneTab, setPaneTab] = useState<PaneTabState | null>(null);
  const [shownTab, setShownTab] = useState<string | null>(null);
  const documentPaneRef = useRef<HTMLElement>(null);
  const spaceBridge = useSpaceBridge();
  const [openState, setOpenState] = useState<ProjectOpenState | null>(null);
  const projectOpen = resolveProjectOpen(openState, props.projectId, archived);
  const setProjectOpen = (open: boolean) => {
    setOpenState({ projectId: props.projectId, open });
    if (!archived) writeProjectOpen(props.projectId, open);
  };
  const [enablingAi, setEnablingAi] = useState(false);
  const conv = useRoomConversation(props);
  const approval = useDocumentApproval({
    projectId: props.projectId,
    reload: conv.reloadAsync,
    closeProject: () => setProjectOpen(false),
    onChanged: props.onChanged,
  });
  const docs = usePaneDocuments({
    projectId: props.projectId,
    artifacts: props.artifacts,
    following: {
      working: conv.phase.streaming || conv.phase.thinking,
      liveText: `${conv.liveTurn?.text ?? ""}\n${conv.latestAssistant ?? ""}`,
    },
    approveArtifact: approval.approveArtifact,
  });
  const hasFiledManual = docs.paneDocuments.some(
    (item) => item.id === USER_MANUAL_TAB,
  );
  const openProject = (tab: string) => {
    const target = tab === MANUAL_TAB && hasFiledManual ? USER_MANUAL_TAB : tab;
    spaceBridge.opening(target);
    const isDocument =
      !isSideTab(target) &&
      docs.paneDocuments.some((item) => item.id === target);
    if (isDocument) docs.chooseDocument(target);
    setPaneTab({
      projectId: props.projectId,
      value: target,
      filedCount: isDocument ? docs.filedCount : null,
    });
    setProjectOpen(true);
  };
  const activePaneTab = resolveActivePaneTab(
    paneTab,
    props.projectId,
    docs.filedCount,
    hasFiledManual,
  );
  const ws = useRoomWorkspace({
    props,
    conv,
    docs,
    approval,
    openProject,
    setProjectOpen,
    shownTab,
    projectOpen,
    isSheetShown: spaceBridge.isSheetShown,
  });
  return {
    view: {
      ...assembleRoomView({
        props,
        conv,
        ws,
        paneTab: activePaneTab,
        shownTab,
        setShownTab,
        setProjectOpen,
        setEnablingAi,
        openProject,
      }),
      paneRef: documentPaneRef,
      spaceRef: spaceBridge.spaceRef,
    },
    projectMenu: ws.projectMenu,
    enableAi: { open: enablingAi, onOpenChange: setEnablingAi },
    liveApp: ws.liveApp,
    spaceScreen: ws.promptBox.spaceScreen,
    questionOutcomes: conv.outcomes,
  };
}
