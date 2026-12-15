import type { AnswerOutcome } from "../screens/question-outcome.tsx";
/**
 * What the project room does once it is ready.
 *
 * One conversation with the coordinator, and the project view beside it. `useRoom` works on the
 * loaded snapshot `useRoomGate` hands over: it holds which project view tab is open, calls the
 * room's parts in turn, each passing on what the next needs, and puts their results together as
 * the view's props. The parts run their effects in the order they are called, so the order below
 * is the order the room's reads, streams and timers start in.
 */
import { useRef, useState } from "react";
import type { QuestionAnswer } from "@corbits-builder/schemas/conversation";
import { stopRun } from "../../../api/activity.ts";
import type { SpaceScreenProps } from "../screens/plugin-screens.tsx";
import { useCommentDrafts, usePromptBox } from "../prompt/prompt-box.model.ts";
import type { ReadyRoomProps } from "./room-gate.model.ts";
import { useProjectRestore } from "./project-restore.model.ts";
import { useDelivery } from "../prompt/delivery.model.ts";
import { usePaneDocuments } from "../pane/pane-documents.model.ts";
import { useScreenSupplies } from "./screen-supplies.model.ts";
import { useAppPreview } from "../app/app-preview.model.ts";
import type { EnableAiDialogProps } from "../../model-setup.model.ts";
import type { RoomContent } from "./room.types.ts";
import { roomDock } from "../prompt/room-dock.ts";
import { useProjectSidebar } from "../sidebar/project-sidebar.model.ts";
import type { ProjectMenuHost } from "../../project-menu.model.ts";
import type { RoomSession } from "../room-session.ts";
import { useRoomConversation } from "./room-conversation.model.ts";
import {
  buildDocumentPane,
  buildRoomLayout,
  buildRoomThread,
  buildTopRight,
  resolveEmptyConversation,
  screenShowsTab,
} from "./room-view-builders.ts";

function useRoomDocumentsAndDelivery(
  props: ReadyRoomProps,
  conv: ReturnType<typeof useRoomConversation>,
  openProject: (tab: string) => void,
  setProjectOpen: (open: boolean) => void,
) {
  const { projectId, onChanged, runTenantId, snapshot, refetchProject } = props;
  const restore = useProjectRestore({ projectId, refetchProject, onChanged });
  const docs = usePaneDocuments({
    projectId,
    archived: conv.archived,
    snapshot,
    following: {
      working: conv.phase.streaming || conv.phase.thinking,
      liveText: `${conv.liveTurn?.text ?? ""}\n${conv.latestAssistant ?? ""}`,
    },
    reload: conv.reload,
    onChanged,
    closeProject: () => setProjectOpen(false),
  });
  const answerScreen = async (signalName: string, given: QuestionAnswer) => {
    const isCurrent =
      conv.screenQuestion !== undefined &&
      signalName === conv.screenQuestion.signalName;
    const accepted = conv.screenDecides && isCurrent && "output" in given;
    const requestedChanges =
      conv.screenDecides && isCurrent && "reply" in given;
    const targetTab = requestedChanges
      ? screenShowsTab(conv.screenAsks?.shows, docs.paneDocuments)
      : null;
    const sent = await conv.answer(signalName, given);
    if (sent && accepted) setProjectOpen(false);
    else if (sent && targetTab !== null) openProject(targetTab);
    return sent;
  };
  const { deliver, send } = useDelivery({
    composer: conv.composer,
    question: { openQuestion: conv.openQuestion, answer: answerScreen },
  });
  const screenData = useScreenSupplies({
    projectId,
    archived: conv.archived,
    runTenantId,
    snapshot,
    screenQuestion: conv.screenQuestion,
    questions: conv.questions,
    shownDocuments: docs.shownDocuments,
    openDocument: openProject,
    drafted: conv.composer.text.trim().length > 0,
    reload: conv.reload,
  });
  const { liveApp, userManual } = useAppPreview({ projectId, snapshot });
  return {
    restore,
    docs,
    answerScreen,
    deliver,
    send,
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
    question: conv.openQuestion !== undefined && !conv.screenDecides,
    sending: conv.phase.busy,
    mail: (message, clearBox) =>
      conv.screenDecides
        ? base.deliver(message, clearBox)
        : conv.composer.mail(message, clearBox),
  });
  const promptBox = usePromptBox(session, {
    openQuestion: conv.openQuestion,
    onAnswer: base.answerScreen,
    sending: conv.composer.sending,
    plan: props.snapshot.plan.steps,
    screens: props.snapshot.plan.screens.filter((screen) =>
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
    plan: props.snapshot.plan.steps,
    documents: base.docs.paneDocuments,
    appShown: base.liveApp !== null,
    manualShown: base.userManual !== null,
    waitsOn: base.screenData.waitsOn,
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
  const activeRunId = conv.runId;
  const onStop =
    activeRunId === null
      ? undefined
      : () => {
          void (async () => {
            try {
              await stopRun(props.projectId, activeRunId);
            } finally {
              conv.reload();
            }
          })();
        };
  return roomDock({
    archived: conv.archived,
    restore: ws.restore,
    modelNeeded: props.start.modelNeeded?.message ?? null,
    providerMissing: props.start.providerMissing,
    startFault: props.start.fault,
    onOpenSettings: props.onOpenSettings,
    onRetryStart: () => void props.start.retry(),
    phase: conv.phase,
    composer: {
      box: conv.composer.box,
      onSend: ws.send,
      ...(onStop === undefined ? {} : { onStop }),
      onEnableAi: () => args.setEnablingAi(true),
      suggestedReplies: conv.replies,
      onReply: (reply) => void ws.deliver(reply),
      questionOpen: conv.openQuestion !== undefined,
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
        approvals: conv.settledApprovals,
        sentId: conv.sentId,
        questions: conv.questions,
        events: conv.events,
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

/** The room with its first read in hand: everything here works on a loaded snapshot. */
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
