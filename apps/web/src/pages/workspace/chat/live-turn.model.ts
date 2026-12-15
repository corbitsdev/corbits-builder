import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { type } from "arktype";
import { toast } from "sonner";
import type { ConversationPart } from "@corbits/react-ui";
import { wording } from "../../../config.ts";
import { keys } from "../../../queries/keys.ts";
import { subscribeWorkflowRun } from "../../../api/run-stream.ts";
import type {
  ConversationEvent,
  ConversationTurn,
} from "../../../api/conversation.ts";
import { humanFault } from "../../../lib/human-fault.ts";
import {
  awaitingCommit,
  committedSteps,
  emptyLiveRun,
  foldLiveRun,
  latestAssistantAt,
  pendingLiveTurn,
  sameParts,
  type LiveRun,
} from "./live-run.ts";
import { withPendingSends, type SentMessage } from "./pending-sends.ts";
import {
  savedResults,
  savedTurnSteps,
  useSavedRunSteps,
} from "./run-preview.ts";
import { useSessionMemory, withEntries } from "./session-memory.ts";
import { visibleChatText, withSteps } from "./visible-chat.ts";

/**
 * The coordinator's turn as the room shows it. The durable mirror is the committed transcript; the
 * run's stream fills the gap while a message run is producing it, and each committed reply keeps
 * the thinking and tool work this session watched, or else its saved calls. A run that died before
 * replying is said once.
 */

const NO_STEPS: ReadonlyMap<number, readonly ConversationPart[]> = new Map();

function useLiveRunStream({
  projectId,
  runId,
  runTenantId,
  committedAt,
  reload,
}: {
  projectId: string;
  runId: string | null;
  runTenantId: string | undefined;
  committedAt: number | null;
  reload: () => void;
}): LiveRun {
  const runKey = `${projectId}:${runId ?? ""}:${runTenantId ?? ""}`;
  const [liveRunState, setLiveRunState] = useState<{
    key: string;
    run: LiveRun;
  }>(() => ({ key: runKey, run: emptyLiveRun }));
  const liveRunRef = useRef<LiveRun>(emptyLiveRun);
  const onReload = useEffectEvent(reload);
  const onStreamEvent = useEffectEvent(
    (event: Parameters<typeof foldLiveRun>[1]) => {
      const next = foldLiveRun(liveRunRef.current, event, committedAt);
      liveRunRef.current = next.run;
      setLiveRunState({ key: runKey, run: next.run });
      if (next.reload) onReload();
    },
  );

  // The durable mirror is the committed transcript. The stream fills the gap
  // while a message run is producing it, and says when to read the room
  // again. A dropped stream reads the room too: the coordinator run it named
  // may have been replaced, and a new run id resubscribes here.
  useEffect(() => {
    liveRunRef.current = emptyLiveRun;
    if (runId === null || runTenantId === undefined) return;
    return subscribeWorkflowRun(runTenantId, runId, {
      onEvent: onStreamEvent,
      onChange: onReload,
      onReconnect: onReload,
      onError: onReload,
    }).unsubscribe;
  }, [projectId, runId, runTenantId, runKey]);

  return liveRunState.key === runKey ? liveRunState.run : emptyLiveRun;
}

const FailureBody = type({ message: "string" });

function useRunFailureNotice(
  runId: string | null,
  events: readonly ConversationEvent[] | null,
  mirror: readonly ConversationTurn[],
  fail: (message: string) => void,
) {
  const reportedFailure = useRef<{ runId: string | null; seq: number } | null>(
    null,
  );
  const failComposer = useEffectEvent(fail);
  useEffect(() => {
    if (!events) return;
    const failure = [...events]
      .reverse()
      .find(
        (event) => event.type === "StepFailed" || event.type === "RunFailed",
      );
    if (!failure) return;
    const failureAt =
      typeof failure.body["at"] === "string"
        ? Date.parse(failure.body["at"])
        : Number.NaN;
    const latestAssistant = latestAssistantAt(mirror);
    if (
      latestAssistant !== null &&
      !Number.isNaN(failureAt) &&
      latestAssistant > failureAt
    )
      return;
    if (
      reportedFailure.current?.runId === runId &&
      reportedFailure.current.seq === failure.seq
    )
      return;
    reportedFailure.current = { runId, seq: failure.seq };
    const parsed = FailureBody(failure.body);
    const visible =
      parsed instanceof type.errors ? "" : visibleChatText(parsed.message);
    const message =
      visible.length > 0
        ? humanFault(new Error(visible), wording.message.coordinatorStopped)
        : wording.message.coordinatorStopped;
    failComposer(message);
    toast.error(message);
  }, [runId, events, mirror]);
}

export function useLiveTurn({
  projectId,
  runId,
  runTenantId,
  events,
  mirror,
  reload,
  composer,
}: {
  projectId: string;
  /** The coordinator run to stream; null while none is bound or the project is archived. */
  runId: string | null;
  runTenantId: string | undefined;
  /** The room's conversation events; null until a coordinator is bound. */
  events: readonly ConversationEvent[] | null;
  mirror: readonly ConversationTurn[];
  reload: () => void;
  composer: {
    /** The person's messages sent from here that the mirror may not have yet. */
    sent: readonly SentMessage[];
    /** Says the coordinator stopped, in place of the reply the person waits on. */
    fail: (message: string) => void;
  };
}) {
  const committedAt = latestAssistantAt(mirror);
  const liveRun = useLiveRunStream({
    projectId,
    runId,
    runTenantId,
    committedAt,
    reload,
  });
  useRunFailureNotice(runId, events, mirror, composer.fail);

  // Each committed reply's thinking and tool work, as this session watched it.
  const stepsByAt = useSessionMemory(NO_STEPS, (known) =>
    withEntries(known, committedSteps(liveRun, mirror), sameParts),
  );
  // What this session watched the coordinator do wins; a reply from before it has its saved calls.
  const coordinatorSteps = useSavedRunSteps(runTenantId, runId);
  // A call the person answered in its place never streams its result, so the saved calls are read
  // again on each conversation event, an answer among them, and each committed reply.
  const queryClient = useQueryClient();
  const eventCount = events?.length;
  useEffect(() => {
    if (runId === null || runTenantId === undefined) return;
    void queryClient.invalidateQueries({
      queryKey: keys.runSteps(runTenantId, runId),
    });
  }, [queryClient, runTenantId, runId, committedAt, eventCount]);
  const turns = withSteps(
    withPendingSends(mirror, composer.sent),
    stepsByAt,
    savedTurnSteps(
      coordinatorSteps.steps,
      mirror.flatMap((turn) => (turn.role === "assistant" ? [turn.at] : [])),
    ),
  );
  // What each of the coordinator's calls returned, saved or as this session watched it.
  const coordinatorResults = new Map([
    ...savedResults(coordinatorSteps.steps),
    ...liveRun.results,
  ]);

  return {
    liveRun,
    /** A run closed and the mirror has not committed its reply yet. */
    settling: awaitingCommit(liveRun, mirror),
    /** The committed transcript with the person's pending sends and each reply's steps. */
    turns,
    coordinatorResults,
    /** The reply the stream is producing that the mirror has not committed. */
    liveTurn: pendingLiveTurn(liveRun, mirror),
  };
}
