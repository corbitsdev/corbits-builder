import { useRef, useState } from "react";
import {
  showsScreen,
  type ConversationQuestion,
  type PendingDocumentApproval,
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
import { useDelivery } from "../prompt/delivery.model.ts";
import { useCommentDrafts, usePromptBox } from "../prompt/prompt-box.model.ts";
import { roomDock } from "../prompt/room-dock.ts";
import type { RoomSession } from "../room-session.ts";
import type { SpaceScreenProps } from "../screens/plugin-screens.tsx";
import type { AnswerOutcome } from "../screens/question-outcome.tsx";
import { useProjectSidebar } from "../sidebar/project-sidebar.model.ts";
import { useProjectRestore } from "./project-restore.model.ts";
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
import type { RoomContent } from "./room.types.ts";
import { useScreenSupplies } from "./screen-supplies.model.ts";
import { isStickyFeedbackActive, type StickyFeedback } from "./sticky-state.ts";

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

function useRoomDocumentsAndDelivery(
  props: ReadyRoomProps,
  conv: ReturnType<typeof useRoomConversation>,
  openProject: (tab: string) => void,
  setProjectOpen: (open: boolean) => void,
) {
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
  const docs = usePaneDocuments({
    projectId,
    artifacts,
    following: {
      working: conv.phase.streaming || conv.phase.thinking,
      liveText: `${conv.liveTurn?.text ?? ""}\n${conv.latestAssistant ?? ""}`,
    },
    reload: conv.reloadAsync,
    onChanged,
    closeProject: () => setProjectOpen(false),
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
    const isFeedback = "reply" in given && options?.cancel !== true;
    const requestedChanges = conv.screenDecides && isCurrent && isFeedback;
    const targetTab = requestedChanges
      ? screenShowsTab(conv.screenAsks?.shows, docs.paneDocuments)
      : null;
    const sent = await conv.answer(questionId, given);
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
  const approvePendingDocument = async (approval: PendingDocumentApproval) => {
    try {
      await approveDocument(projectId, approval.artifactId, approval.version);
      await conv.reloadAsync();
      onChanged();
    } catch (cause) {
      toast.error(
        await humanFaultWithCode(cause, wording.documentApproval.failed),
      );
    }
  };
  const { liveApp, userManual } = useAppPreview({
    projectId,
    conversationSeq: conversation.seq,
  });
  return {
    restore,
    docs,
    answerScreen,
    approvePendingDocument,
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

function useRoomWorkspace(
  props: ReadyRoomProps,
  conv: ReturnType<typeof useRoomConversation>,
  openProject: (tab: string) => void,
  setProjectOpen: (open: boolean) => void,
  shownTab: string | null,
  projectOpen: boolean,
) {
  const base = useRoomDocumentsAndDelivery(
    props,
    conv,
    openProject,
    setProjectOpen,
  );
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
    onApprovePending: base.approvePendingDocument,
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
  const { sidebar, projectMenu } = useProjectSidebar(session, {
    title: props.projectTitle,
    project: props.menuProject,
    onProjectChanged: props.onChanged,
    onProjectError: props.onProjectError,
    onOpenSettings: props.onOpenSettings,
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
  return roomDock({
    archived: conv.archived,
    restore: ws.restore,
    providerMissing: props.providerMissing,
    phase: conv.phase,
    composer: {
      box: conv.composer.box,
      onSend: ws.send,
      ...(onStop === undefined ? {} : { onStop }),
      conversationFault: conv.conversationError,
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
}): Omit<RoomContent, "paneRef"> {
  const { props, conv, ws, paneTab, shownTab, openProject } = args;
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
    space: ws.promptBox.space,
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
      updating:
        conv.phase.streaming || conv.phase.thinking || conv.composer.sending,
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
  const [paneTab, setPaneTab] = useState<{ value: string } | null>(null);
  const [shownTab, setShownTab] = useState<string | null>(null);
  const documentPaneRef = useRef<HTMLElement>(null);
  const [projectOpen, setProjectOpen] = useState(false);
  const [enablingAi, setEnablingAi] = useState(false);
  const conv = useRoomConversation(props);
  const openProject = (tab: string) => {
    setPaneTab({ value: tab });
    setProjectOpen(true);
  };
  const ws = useRoomWorkspace(
    props,
    conv,
    openProject,
    setProjectOpen,
    shownTab,
    projectOpen,
  );
  return {
    view: {
      ...assembleRoomView({
        props,
        conv,
        ws,
        paneTab,
        shownTab,
        setShownTab,
        setProjectOpen,
        setEnablingAi,
        openProject,
      }),
      paneRef: documentPaneRef,
    },
    projectMenu: ws.projectMenu,
    enableAi: { open: enablingAi, onOpenChange: setEnablingAi },
    liveApp: ws.liveApp,
    spaceScreen: ws.promptBox.spaceScreen,
    questionOutcomes: conv.outcomes,
  };
}
