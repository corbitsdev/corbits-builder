import { showsScreen } from "@corbits-builder/schemas/conversation";
import type { ReadyRoomProps } from "./room-gate.model.ts";
import { useComposer } from "../prompt/composer.model.ts";
import { useQuestions } from "../screens/questions.model.ts";
import { useDecisions } from "../approvals/decisions.model.ts";
import { useSettledApprovals } from "../approvals/settled-approvals.ts";
import {
  useBindPoll,
  useRoomReload,
  useSettleReloads,
} from "./room-reload.model.ts";
import { suggestedReplies } from "../chat/suggested-replies.ts";
import { sentItemId, withLiveTurn } from "../chat/visible-chat.ts";
import { roomPhase } from "../prompt/room-status.ts";
import { useLiveTurn } from "../chat/live-turn.model.ts";
import { screenWords } from "../roles.ts";

function useRoomLivePhase(args: {
  props: ReadyRoomProps;
  runId: string | null;
  reload: () => void;
  composer: ReturnType<typeof useComposer>;
  questionOpen: boolean;
}) {
  const { props, runId, reload, composer, questionOpen } = args;
  const { projectId, status, runTenantId, snapshot, start } = props;
  const events = snapshot.conversation.events;
  const mirror = snapshot.conversation.turns;
  const { liveRun, settling, turns, liveTurn } = useLiveTurn({
    projectId,
    runId,
    runTenantId,
    events,
    mirror,
    reload,
    composer,
  });
  const { waits, activity } = useDecisions({ projectId, status, snapshot });
  const settledApprovals = useSettledApprovals(projectId);
  useSettleReloads(settling, reload);
  const latestAssistant = [...mirror]
    .reverse()
    .find((turn) => turn.role === "assistant")?.text;
  const phase = roomPhase({
    status,
    bound: events !== null,
    mirror,
    lastTurnRole: turns.at(-1)?.role,
    liveRun,
    runId,
    waits,
    questionOpen,
    coordinator: activity?.agents.find(
      (agent) => agent.role === "coordinator",
    ),
    sending: composer.sending,
    failed: composer.failed,
    awaitingSince: composer.awaitingSince,
    startFault: start.fault,
    modelNeeded: start.modelNeeded !== null,
    providerMissing: start.providerMissing,
  });
  const shownTurns = withLiveTurn(turns, liveTurn, phase.streaming);
  const lastShown = shownTurns.at(-1);
  const replies =
    lastShown?.role === "assistant" && !phase.streaming && !composer.sending
      ? suggestedReplies(lastShown.text)
      : [];
  useBindPoll(phase.awaitingBind, reload, start.retry);
  return {
    settledApprovals,
    latestAssistant,
    liveTurn,
    phase,
    shownTurns,
    replies,
    sentId: sentItemId(turns, composer.sent.length > 0),
  };
}

/** Runs the room's conversation, live turn, question, decision, and phase hooks in effect order. */
export function useRoomConversation(props: ReadyRoomProps) {
  const { projectId, onChanged, openingMessage, status, snapshot } = props;
  const archived = status === "archived";
  const events = snapshot.conversation.events;
  const mirror = snapshot.conversation.turns;
  const runId = archived ? null : snapshot.conversation.runId;
  const reload = useRoomReload(projectId, status);
  const composer = useComposer({
    projectId,
    openingMessage,
    mirror,
    onChanged,
    reload,
  });
  const { questions, openQuestion, answer, outcomes } = useQuestions({
    projectId,
    runId,
    loaded: snapshot.conversation.questions,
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
  const live = useRoomLivePhase({
    props,
    runId,
    reload,
    composer,
    questionOpen: openQuestion !== undefined,
  });

  return {
    archived,
    runId,
    events,
    reload,
    composer,
    questions,
    openQuestion,
    answer,
    outcomes,
    screenQuestion,
    screenAsks,
    screenDecides: screenQuestion !== undefined && screenAsks?.decides === true,
    ...live,
  };
}
