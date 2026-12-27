import type { SettledFolder } from "../../../components/composer/project-folder.ts";
import { wording } from "../../../config.ts";
import { composerPlaceholder } from "./composer-placeholder.ts";
import type { BoxComments, PromptBox } from "./prompt-box.model.ts";
import type {
  DraftComposer,
  DraftDock,
  RemovalBar,
} from "./prompt-box.types.ts";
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
  /** The project's started removal, when there is one. */
  removal: RemovalBar | null;
  providerMissing: boolean;
  phase: Pick<RoomPhase, "busy" | "composerWaits" | "streaming" | "thinking">;
  composer: {
    box: Pick<
      DraftComposer,
      "draftKey" | "onTextChange" | "inputRef" | "attachments" | "sendFault"
    >;
    /** Whether the box has words in it. */
    typed: boolean;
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
  };
};

export function roomDock(room: DockRoom): DraftDock {
  const { phase, providerMissing } = room;
  if (room.archived)
    return {
      kind: "archived",
      restoring: room.restore.restoring,
      fault: room.restore.fault,
      onRestore: room.restore.onRestore,
    };
  if (room.removal?.status === "ready")
    return { kind: "removal_ready", removal: room.removal };
  if (room.folderMissing !== null)
    return { kind: "folder_missing", ...room.folderMissing };
  const { box, promptBox, comments } = room.composer;
  const planRunning = promptBox.facts.plan.some((step) =>
    "steps" in step
      ? step.steps.some((child) => child.state === "running")
      : step.state === "running",
  );
  return {
    kind: "composer",
    removal: room.removal,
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
    working: phase.streaming || phase.thinking || planRunning,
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
    suggestedReplies: room.composer.suggestedReplies,
    onReply: room.composer.onReply,
    // Words typed or comments beside a screen asking to approve something ask for changes instead.
    sendLabel:
      promptBox.decides && (room.composer.typed || (comments?.count ?? 0) > 0)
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
