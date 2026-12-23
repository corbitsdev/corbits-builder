import type { SettledFolder } from "../../../components/composer/project-folder.ts";
import { wording } from "../../../config.ts";
import { composerPlaceholder } from "./composer-placeholder.ts";
import type { NotificationOffer } from "./notification-offer.model.ts";
import type { BoxComments, PromptBox } from "./prompt-box.model.ts";
import type { RoomDock } from "./prompt-box.types.ts";
import type { RoomComposer } from "./room-composer-parts.tsx";
import type { RoomPhase } from "./room-status.ts";

export type DockRoom = {
  archived: boolean;
  restore: { restoring: boolean; fault: string | null; onRestore: () => void };
  /** A folder project's folder that the server cannot find, with the way to look again. */
  folderMissing: {
    path: string;
    retrying: boolean;
    onRetry: () => void;
  } | null;
  providerMissing: boolean;
  phase: Pick<RoomPhase, "busy" | "composerWaits" | "streaming" | "thinking">;
  composer: {
    box: Pick<
      RoomComposer,
      "text" | "onTextChange" | "inputRef" | "attachments" | "sendFault"
    >;
    onSend: () => void;
    onStop?: () => void;
    conversationFault?: string | null;
    conversationFaultCode?: string | undefined;
    onRetryConversation?: () => void;
    onEnableAi: () => void;
    suggestedReplies: readonly string[];
    onReply: (reply: string) => void;
    questionOpen: boolean;
    /** What the open question's screen asks of the prompt box, when it says. */
    screenReply: string | undefined;
    nothingFiled: boolean;
    promptBox: Pick<PromptBox, "facts" | "status" | "decides">;
    comments: BoxComments | null;
    /** The folder a folder project works in, for the row under the box. */
    folder: SettledFolder | null;
    notificationOffer: NotificationOffer | null;
  };
};

/** Whether Builder works on the project now, in the conversation or on a step of the plan. */
export function isWorking(
  phase: Pick<DockRoom["phase"], "streaming" | "thinking">,
  plan: PromptBox["facts"]["plan"],
): boolean {
  return (
    phase.streaming ||
    phase.thinking ||
    plan.some((step) =>
      "steps" in step
        ? step.steps.some((child) => child.state === "running")
        : step.state === "running",
    )
  );
}

export function roomDock(room: DockRoom): RoomDock {
  const { phase, providerMissing } = room;
  if (room.archived)
    return {
      kind: "archived",
      restoring: room.restore.restoring,
      fault: room.restore.fault,
      onRestore: room.restore.onRestore,
    };
  if (room.folderMissing !== null)
    return { kind: "folder_missing", ...room.folderMissing };
  const { box, promptBox, comments } = room.composer;
  return {
    kind: "composer",
    ...box,
    onSend: room.composer.onSend,
    ...(room.composer.onStop === undefined
      ? {}
      : { onStop: room.composer.onStop }),
    ...(room.composer.conversationFault === undefined ||
    room.composer.conversationFault === null
      ? {}
      : {
          conversationFault: room.composer.conversationFault,
          ...(room.composer.conversationFaultCode === undefined
            ? {}
            : { conversationFaultCode: room.composer.conversationFaultCode }),
          ...(providerMissing ||
          phase.busy ||
          room.composer.onRetryConversation === undefined
            ? {}
            : { onRetryConversation: room.composer.onRetryConversation }),
        }),
    working: isWorking(phase, promptBox.facts.plan),
    placeholder: composerPlaceholder({
      questionsOpen: room.composer.questionOpen,
      screenReply: room.composer.screenReply,
      facts: promptBox.facts,
      nothingFiled: room.composer.nothingFiled,
    }),
    busy: phase.busy,
    disabled: phase.composerWaits,
    needsProvider: providerMissing,
    onEnableAi: room.composer.onEnableAi,
    status: promptBox.status,
    folder: room.composer.folder,
    notificationOffer: room.composer.notificationOffer,
    suggestedReplies: room.composer.suggestedReplies,
    onReply: room.composer.onReply,
    // Words typed or comments beside a screen asking to approve something ask for changes instead.
    sendLabel:
      promptBox.decides &&
      (box.text.trim() !== "" || (comments?.count ?? 0) > 0)
        ? wording.promptBox.waiting.makeChanges
        : null,
    ...(comments === null
      ? {}
      : {
          comments: comments.count,
          commentsBlocked: comments.blocked,
          commentsSending: comments.sending,
          onSendComments: comments.onSend,
          onShowComments: comments.onShow,
          onRemoveComments: comments.onRemove,
        }),
  };
}
