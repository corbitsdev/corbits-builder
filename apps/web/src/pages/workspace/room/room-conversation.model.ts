import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { showsScreen } from "@corbits-builder/schemas/conversation";
import { useProjectStream } from "../../../api/project-stream.ts";
import { replyFault } from "../../../lib/human-fault.ts";
import { keys } from "../../../queries/keys.ts";
import { suggestedReplies } from "../chat/suggested-replies.ts";
import {
  sentItemId,
  withLiveTurn,
  type TranscriptTurn,
} from "../chat/visible-chat.ts";
import { useComposer, type OptimisticSend } from "../prompt/composer.model.ts";
import { roomPhase } from "../prompt/room-status.ts";
import { screenWords } from "../roles.ts";
import { useQuestions } from "../screens/questions.model.ts";
import type { ReadyRoomProps } from "./room-gate.model.ts";

function mergeOptimisticTurns(
  committed: readonly TranscriptTurn[],
  sent: readonly OptimisticSend[],
  conversationSeq: number,
): TranscriptTurn[] {
  const turns: TranscriptTurn[] = [...committed];
  for (const item of sent) {
    if (item.id.startsWith("opening:")) {
      if (committed.length === 0) {
        turns.push({ role: "person", text: item.text, at: item.at });
      }
      continue;
    }
    if (item.seq !== undefined && item.seq <= conversationSeq) continue;
    turns.push({
      role: "person",
      text: item.text,
      at: item.at,
      sending: item.sending,
      ...(item.files === undefined
        ? {}
        : {
            parts: [
              ...item.files,
              ...(item.text.length === 0
                ? []
                : [{ kind: "text" as const, text: item.text }]),
            ],
          }),
    });
  }
  return turns;
}

/** Runs the Core-native SSE stream, conversation turns, composer, questions, and phase state. */
export function useRoomConversation(props: ReadyRoomProps) {
  const {
    projectId,
    onChanged,
    openingMessage,
    status,
    conversation,
    providerMissing,
  } = props;
  const queryClient = useQueryClient();
  const archived = status === "archived";

  const reloadAsync = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: keys.conversation.of(projectId),
      }),
      queryClient.invalidateQueries({
        queryKey: keys.plan.of(projectId),
      }),
      queryClient.invalidateQueries({
        queryKey: keys.artifacts.of(projectId),
      }),
    ]);
  }, [projectId, queryClient]);

  const reload = useCallback(() => {
    void reloadAsync();
  }, [reloadAsync]);

  const { liveDelta } = useProjectStream({
    projectId,
    enabled: !archived,
    initialSeq: conversation.seq,
  });

  const openLoaded = archived
    ? undefined
    : conversation.questions.find((q) => q.status === "open");
  const canSettleOnMaterials =
    openLoaded !== undefined &&
    (showsScreen(openLoaded)
      ? screenWords(openLoaded.asked.plugin, openLoaded.asked.action)
          ?.settlesOnMaterials === true
      : openLoaded.asked.questions.length > 0 &&
        openLoaded.asked.questions.every((q) => q.custom === true));
  const settleQuestionId = canSettleOnMaterials
    ? openLoaded.questionId
    : undefined;

  const composer = useComposer({
    projectId,
    openingMessage,
    settleQuestionId,
    conversationSeq: conversation.seq,
    conversationStatus: conversation.status,
    onChanged,
    reload,
  });

  const { questions, openQuestion, answer, outcomes } = useQuestions({
    projectId,
    loaded: conversation.questions,
    archived,
    reload,
    onChanged,
    setSending: composer.setSending,
  });

  const screenQuestion =
    openQuestion !== undefined && showsScreen(openQuestion)
      ? openQuestion
      : undefined;
  const screenAsks =
    screenQuestion === undefined
      ? undefined
      : screenWords(screenQuestion.asked.plugin, screenQuestion.asked.action);

  const committed: TranscriptTurn[] = conversation.messages.map((item) => ({
    role: item.role,
    text: item.text,
    at: Date.parse(item.at) || 0,
  }));
  const turns = mergeOptimisticTurns(
    committed,
    composer.sent,
    conversation.seq,
  );

  const liveText = liveDelta?.text ?? "";
  const phase = roomPhase({
    status,
    conversationStatus: conversation.status,
    liveStreaming: liveText.length > 0,
    sending: composer.sending,
    failed: composer.failed,
    providerMissing,
  });

  const liveTurn =
    phase.streaming && liveText.length > 0
      ? {
          text: liveText,
          parts: [{ kind: "text" as const, text: liveText }],
        }
      : null;

  const shownTurns = withLiveTurn(turns, liveTurn, phase.streaming);
  const lastShown = shownTurns.at(-1);
  const replies =
    lastShown?.role === "assistant" && !phase.streaming && !composer.sending
      ? suggestedReplies(lastShown.text)
      : [];
  const latestAssistant = [...committed]
    .reverse()
    .find((turn) => turn.role === "assistant")?.text;
  const hasConversationError =
    !archived &&
    conversation.status === "error" &&
    (conversation.errorCode !== undefined ||
      (conversation.error !== undefined && conversation.error.trim() !== ""));
  const conversationError = hasConversationError
    ? replyFault(conversation.error ?? "", conversation.errorCode)
    : null;
  const conversationErrorCode = hasConversationError
    ? conversation.errorCode
    : undefined;

  return {
    archived,
    runId: archived ? null : (conversation.activeRun?.runId ?? null),
    pendingDocumentApproval: archived
      ? null
      : conversation.pendingDocumentApproval,
    conversationError,
    conversationErrorCode,
    reload,
    reloadAsync,
    composer,
    questions,
    openQuestion,
    answer,
    outcomes,
    screenQuestion,
    screenAsks,
    screenDecides: screenQuestion !== undefined && screenAsks?.decides === true,
    latestAssistant,
    liveTurn,
    phase,
    shownTurns,
    replies,
    sentId: sentItemId(turns, composer.sent.length > 0),
  };
}
