import { useRef, useState } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import type { ProjectArtifact } from "../../../api/types.ts";
import { isApproved, type LiveApp } from "@corbits-builder/schemas/artifact";
import {
  showsScreen,
  type ConversationQuestion,
  type PendingDocumentApproval,
  type QuestionAnswer,
  type QuestionScreen,
} from "@corbits-builder/schemas/conversation";
import type { PlanView } from "@corbits-builder/schemas/plan";
import type { ShownScreen } from "@corbits-builder/schemas/project";
import { keys } from "../../../queries/keys.ts";
import { wording } from "../../../config.ts";
import { useUnsent } from "../../../lib/unsent.ts";
import {
  afterSent,
  commentedDocument,
  commentsMessage,
  commentsSend,
  deleteDraft,
  draftsKey,
  readDrafts,
  restoreDrafts,
  saveDraft,
  storedDrafts,
  type CommentDraft,
} from "../documents/comments.ts";
import type { ProjectComments } from "../documents/document-page.model.ts";
import type { SpaceScreenProps } from "../screens/plugin-screens.tsx";
import type { AnswerOptions } from "../screens/questions-model.ts";
import { screenWords } from "../roles.ts";
import { roomStatus, type RoomStatusFacts } from "./room-status.ts";
import type { BoxWaiting } from "./prompt-box.types.ts";
import type { ScreenLookup } from "../screens/screens.ts";
import type {
  HostSupplies,
  ListedHostProps,
  ProjectValuesStore,
} from "../screens/screen-question.tsx";
import type { SeenVersions } from "../pane/seen-versions.ts";
import type { StatusPillContent } from "./status-pill.tsx";
import {
  spaceScreens,
  waitingOn,
  type WaitingScreenSource,
} from "./waiting.ts";
import type { RoomSession } from "../room-session.ts";
import { LIVE_TAB } from "../tab-follow.ts";

/** What the room already knows and does, which the box, the pill and the space are made from. */
export type PromptBoxRoom = {
  /** The coordinator's open question, if any. */
  openQuestion: ConversationQuestion | undefined;
  /** Whether the open question is temporarily set aside into a collapsed bar. */
  questionSetAside?: boolean | undefined;
  /** Sets aside the open question so the person can chat normally. */
  onSetAsideQuestion?: (() => void) | undefined;
  /** Restores a set-aside question card. */
  onRestoreQuestion?: (() => void) | undefined;
  onAnswer: (
    questionId: string,
    answer: QuestionAnswer,
    options?: AnswerOptions,
  ) => Promise<boolean>;
  /** Durable pending document approval from GET /conversation. */
  pendingDocumentApproval: PendingDocumentApproval | null;
  onApprovePending?: (approval: PendingDocumentApproval) => Promise<void>;
  /** A message or an answer is on its way. */
  sending: boolean;
  plan: PlanView["steps"];
  /** The screens plugins show of their own accord. */
  screens: readonly ShownScreen[];
  screenOf: ScreenLookup;
  supplies: HostSupplies;
  projectValues: ProjectValuesStore;
  /** Runs a plugin's action from its own screen; resolves to why it failed, if it did. */
  act: ListedHostProps["act"];
  /** The coordinator is mid-turn. */
  thinking: boolean;
  /** The documents the project view lists, and the versions this viewer opened. */
  documents: readonly ProjectArtifact[];
  seen: SeenVersions;
  /** The project has an app to run. */
  hasApp: boolean;
};

export type PromptBox = {
  /** The one card the box holds. */
  waiting: BoxWaiting | null;
  /**
   * The first plugin screen waiting: one for the page opens in the plugin space, any other in the
   * box's card once it is the box's turn; null while none is shown. It names the kind of filed
   * artifact it shows more of, when its plugin says.
   */
  space: {
    key: string;
    title: string;
    place: "page" | "box" | "modal";
    shows: string | null;
  } | null;
  spaceScreen: SpaceScreenProps | null;
  /** The pill's line and button. */
  status: StatusPillContent | null;
  /** The facts the pill's line comes from. The box's placeholder reads them too. */
  facts: RoomStatusFacts;
  /**
   * The coordinator waits on a screen asking the person to accept something, such as approving a
   * document; words typed instead ask for changes.
   */
  decides: boolean;
};

/** What the room knows that the comment drafts and their sending need. */
export type CommentsRoom = {
  /** A message or an answer is on its way. */
  sending: boolean;
  /**
   * Sends one ordinary message as the person; resolves whether it went. With the person's own
   * words in it, the box is cleared once it went.
   */
  mail: (message: string, clearBox: boolean) => Promise<boolean>;
};

/** The comment token in the prompt box: how many wait, sending, showing and removing them. */
export type BoxComments = {
  count: number;
  /** Why they cannot be sent now, naming what to deal with first; null while they can. */
  blocked: string | null;
  sending: boolean;
  /** Sends them as one message, with any words typed beside them last. */
  onSend: (words?: string) => void;
  /** Opens the page they are on. */
  onShow: () => void;
  /** Removes them all, with a moment to undo it. */
  onRemove: () => void;
};

type WaitingItem = ReturnType<typeof waitingOn>[number];
type SpaceWaiting = ReturnType<typeof spaceScreens>[number];

const at = (iso: string | undefined) =>
  iso === undefined ? Number.NaN : Date.parse(iso);

function buildBoxWaiting(
  card: WaitingItem,
  session: RoomSession,
  room: PromptBoxRoom,
  decides: boolean,
): BoxWaiting | null {
  if (card.kind === "screen")
    return { kind: "screen", title: card.title, decides };
  const { openQuestion } = room;
  if (openQuestion === undefined || showsScreen(openQuestion)) return null;
  return {
    kind: "question",
    question: openQuestion,
    disabled: room.sending || session.archived,
    onAnswer: (answer) => room.onAnswer(openQuestion.questionId, answer),
    ...(room.questionSetAside === true ? { setAside: true } : {}),
    ...(room.onSetAsideQuestion === undefined
      ? {}
      : { onSetAside: room.onSetAsideQuestion }),
    ...(room.onRestoreQuestion === undefined
      ? {}
      : { onRestore: room.onRestoreQuestion }),
  };
}

function buildSpaceScreen(params: {
  first: SpaceWaiting | undefined;
  held: boolean;
  shown: ShownScreen | undefined;
  session: RoomSession;
  room: PromptBoxRoom;
}): SpaceScreenProps | null {
  const { first, held, shown, session, room } = params;
  if (first === undefined || held) return null;
  if (first.from === "question") {
    const { openQuestion } = room;
    if (openQuestion === undefined || !showsScreen(openQuestion)) return null;
    return {
      kind: "question",
      question: {
        questionId: openQuestion.questionId,
        host: room.screenOf(openQuestion.asked)?.host,
        input: openQuestion.asked.input,
        projectValues: room.projectValues,
        answer: undefined,
        disabled: room.sending || session.archived,
        onAnswer: (answer, options) =>
          room.onAnswer(openQuestion.questionId, answer, options),
        supplies: room.supplies,
      },
    };
  }
  const Listed = shown === undefined ? undefined : room.screenOf(shown)?.listed;
  if (shown === undefined || Listed === undefined) return null;
  return {
    kind: "plugin",
    name: `${shown.plugin} ${shown.action}`,
    Listed,
    listed: { state: shown.state, act: room.act, host: room.supplies },
  };
}

function buildStatusPill(
  session: RoomSession,
  facts: RoomStatusFacts,
): StatusPillContent | null {
  const line = session.archived ? null : roomStatus(facts);
  if (line === null) return null;
  const action = line.action;
  if (action === null) return { state: line.state, label: line.label };
  return {
    state: line.state,
    label: line.label,
    action: action.label,
    onAction: () => {
      if (action.kind === "openDocument") session.openTab(action.id);
      else if (action.kind === "openApp") session.openTab(LIVE_TAB);
      else session.send(action.message);
    },
  };
}

function screenTitle(
  plugin: string,
  action: string,
  input: QuestionScreen["input"],
): WaitingScreenSource {
  return {
    plugin,
    action,
    title: screenWords(plugin, action)?.label(input) ?? action,
  };
}

function waitingQuestionArg(openQuestion: PromptBoxRoom["openQuestion"]) {
  if (openQuestion === undefined) return null;
  const screen = showsScreen(openQuestion)
    ? screenTitle(
        openQuestion.asked.plugin,
        openQuestion.asked.action,
        openQuestion.asked.input,
      )
    : null;
  return { questionId: openQuestion.questionId, screen };
}

function resolveWaitingState(session: RoomSession, room: PromptBoxRoom) {
  const { openQuestion, screenOf } = room;
  const questionScreen =
    openQuestion !== undefined && showsScreen(openQuestion)
      ? openQuestion.asked
      : undefined;
  const listed = session.archived
    ? []
    : room.screens.filter((screen) => screenOf(screen)?.listed !== undefined);
  const waiting = waitingOn({
    question: waitingQuestionArg(openQuestion),
    screens: listed.map((screen) =>
      screenTitle(screen.plugin, screen.action, {}),
    ),
  });
  const card = waiting[0] ?? null;
  const decides =
    card?.kind === "screen" &&
    card.from === "question" &&
    screenWords(card.plugin, card.action)?.decides === true;
  const first = spaceScreens(waiting)[0];
  const shown =
    first === undefined || first.from === "question"
      ? undefined
      : listed.find(
          (screen) =>
            screen.plugin === first.plugin && screen.action === first.action,
        );
  const firstScreen = first?.from === "question" ? questionScreen : shown;
  const installed =
    firstScreen === undefined ? undefined : screenOf(firstScreen);
  const place: "page" | "box" | "modal" =
    installed?.placement.slot === "modal"
      ? "modal"
      : installed?.placement.mainPane
        ? "page"
        : "box";
  const held =
    first !== undefined &&
    (place === "box" || place === "modal") &&
    card?.key !== first.key;
  return { card, decides, first, shown, place, held };
}

export function usePromptBox(
  session: RoomSession,
  room: PromptBoxRoom,
): PromptBox {
  const app = useQuery<LiveApp>({
    queryKey: keys.liveApp.of(session.projectId),
    queryFn: skipToken,
    enabled: room.hasApp,
  }).data;
  const { card, decides, first, shown, place, held } = resolveWaitingState(
    session,
    room,
  );
  const [approvingPending, setApprovingPending] = useState(false);
  const approvingPendingRef = useRef(false);
  const approvePending = () => {
    const target = room.pendingDocumentApproval;
    const handler = room.onApprovePending;
    if (target === null || handler === undefined || approvingPendingRef.current)
      return;
    approvingPendingRef.current = true;
    setApprovingPending(true);
    void (async () => {
      try {
        await handler(target);
      } finally {
        approvingPendingRef.current = false;
        setApprovingPending(false);
      }
    })();
  };
  const cardWaiting =
    card === null ? null : buildBoxWaiting(card, session, room, decides);
  const pending = room.pendingDocumentApproval;
  const pendingOpenInPane =
    pending !== null &&
    session.projectOpen &&
    (session.shown === pending.kind ||
      session.shown === `${pending.kind}:${pending.artifactId}`);
  const hasPendingApproval =
    card === null &&
    !session.archived &&
    pending !== null &&
    !pendingOpenInPane &&
    room.onApprovePending !== undefined;
  const waiting: BoxWaiting | null =
    cardWaiting ??
    (hasPendingApproval && pending !== null
      ? {
          kind: "approval",
          approval: pending,
          approving: approvingPending,
          onApprove: approvePending,
        }
      : null);
  const boxDecides = decides || (cardWaiting === null && hasPendingApproval);

  const facts: RoomStatusFacts = {
    sending: room.sending,
    thinking: room.thinking,
    plan: room.plan,
    documents: [...room.documents]
      .sort((left, right) => at(left.filedAt) - at(right.filedAt))
      .map((item) => ({
        id: item.kind,
        title: item.title,
        version: item.version,
        seen: isApproved(item) || room.seen[item.artifactId] === item.version,
      })),
    app: room.hasApp ? (app?.state ?? null) : null,
    asking: cardWaiting !== null || hasPendingApproval,
    projectOpen: session.projectOpen,
  };

  return {
    waiting,
    space:
      first === undefined || held
        ? null
        : {
            key: first.key,
            title: first.title,
            place,
            shows: screenWords(first.plugin, first.action)?.shows ?? null,
          },
    spaceScreen: buildSpaceScreen({ first, held, shown, session, room }),
    status: buildStatusPill(session, facts),
    facts,
    decides: boxDecides,
  };
}

/**
 * The person's comment drafts on the project's documents, kept in this tab beside the unsent
 * message, and the box's row that sends them all as one message.
 */
export function useCommentDrafts(
  session: RoomSession,
  room: CommentsRoom,
): {
  comments: ProjectComments | undefined;
  box: BoxComments | null;
} {
  const [stored, setStored] = useUnsent(draftsKey(session.projectId));
  const drafts = readDrafts(stored);
  const [going, setGoing] = useState(false);
  const change = (next: (drafts: CommentDraft[]) => CommentDraft[]) =>
    setStored((was) => storedDrafts(next(readDrafts(was))));
  const send = commentsSend({
    drafts,
    sending: room.sending || going,
  });

  const sendAll = async (words = "") => {
    if (send.state !== "ready") return;
    const outgoing = drafts;
    setGoing(true);
    try {
      if (
        await room.mail(commentsMessage(outgoing, words), words.trim() !== "")
      )
        change((now) => afterSent(now, outgoing));
    } finally {
      setGoing(false);
    }
  };

  const removeAll = () => {
    const removed = drafts;
    change(() => []);
    toast(wording.promptBox.commentsRemoved(removed.length), {
      action: {
        label: wording.promptBox.undoRemove,
        onClick: () => change((now) => restoreDrafts(now, removed)),
      },
    });
  };

  if (session.archived) return { comments: undefined, box: null };
  return {
    comments: {
      drafts,
      onSave: (draft) => change((now) => saveDraft(now, draft)),
      onDelete: (id) => change((now) => deleteDraft(now, id)),
    },
    box:
      send.state === "none"
        ? null
        : {
            count: drafts.length,
            blocked: null,
            sending: send.state === "sending",
            onSend: (typed) => void sendAll(typed),
            onShow: () => {
              const document = commentedDocument(drafts, session.shown);
              if (document !== undefined) session.openTab(document);
            },
            onRemove: removeAll,
          },
  };
}
