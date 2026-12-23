import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ProjectView } from "@corbits-builder/schemas/project";
import { type } from "arktype";
import { diagnosticLog } from "../lib/diagnostic-log.ts";
import { readJson } from "../lib/json.ts";
import { keys } from "../queries/keys.ts";
import { workspaceTenantId } from "./auth.ts";
import {
  projectPath,
  serverEventSourceCredentials,
  serverOrigin,
} from "./transport.ts";

const StatusPayload = type({
  status: "'working' | 'question' | 'idle' | 'error'",
  seq: "number.integer >= 0",
  "error?": "string",
});

const MessageCreatedPayload = type({
  seq: "number.integer > 0",
  role: "'person' | 'assistant'",
});

const MessageDeltaPayload = type({
  "text?": "string",
  "thinking?": "string",
});

const SeqPayload = type({
  seq: "number.integer >= 0",
});

export type LiveAssistantDelta = {
  text: string;
  thinking: string;
};

const BASE_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 15_000;

function backoffMs(attempt: number): number {
  return Math.min(BASE_BACKOFF_MS * 2 ** attempt, MAX_BACKOFF_MS);
}

/**
 * Subscribes to `GET /api/tenants/:tenantId/projects/:projectId/stream`, tracks the
 * `lastSeq` cursor across reconnects, reconciles TanStack Query caches on open/reconnect,
 * and exposes the live streaming assistant delta while working.
 */
export function useProjectStream({
  projectId,
  enabled,
  initialSeq,
}: {
  projectId: string;
  enabled: boolean;
  initialSeq: number;
}): { liveDelta: LiveAssistantDelta | null } {
  const queryClient = useQueryClient();
  const streamSession = useMemo(
    () => (enabled ? Symbol(projectId) : null),
    [enabled, projectId],
  );
  const [deltaState, setDeltaState] = useState<{
    session: symbol;
    delta: LiveAssistantDelta;
    clearAtSeq?: number;
  } | null>(null);
  const cursorRef = useRef({ projectId, seq: initialSeq });

  useEffect(() => {
    if (cursorRef.current.projectId !== projectId) {
      cursorRef.current = { projectId, seq: initialSeq };
    } else if (initialSeq > cursorRef.current.seq) {
      cursorRef.current.seq = initialSeq;
    }
  }, [projectId, initialSeq]);

  useEffect(() => {
    if (streamSession === null) return;
    let closed = false;
    let source: EventSource | null = null;
    let retryTimer: number | null = null;
    let attempt = 0;

    const advanceSeq = (seq: number) => {
      if (
        cursorRef.current.projectId === projectId &&
        seq > cursorRef.current.seq
      ) {
        cursorRef.current.seq = seq;
      }
      diagnosticLog.stream(projectId, seq);
    };

    const invalidateConversation = () => {
      void queryClient.invalidateQueries({
        queryKey: keys.conversation.of(projectId),
      });
    };

    const invalidatePlan = () => {
      void queryClient.invalidateQueries({
        queryKey: keys.plan.of(projectId),
      });
    };

    const invalidateRoom = () => {
      invalidateConversation();
      invalidatePlan();
      void queryClient.invalidateQueries({
        queryKey: keys.artifacts.of(projectId),
      });
    };

    const invalidateProject = () => {
      void queryClient.invalidateQueries({
        queryKey: keys.project.of(projectId),
      });
      void queryClient.invalidateQueries({
        queryKey: keys.projects,
        exact: true,
      });
    };

    // Where a removal stands moves with the work and the questions, and is read with the project.
    const invalidateRemoval = () => {
      const project = queryClient.getQueryData<ProjectView>(
        keys.project.of(projectId),
      );
      if (project !== undefined && project.removal.status !== "none")
        invalidateProject();
    };

    const connect = async () => {
      let tenantId: string;
      try {
        tenantId = await workspaceTenantId();
      } catch {
        if (!closed) {
          retryTimer = window.setTimeout(
            () => void connect(),
            backoffMs(attempt),
          );
          attempt += 1;
        }
        return;
      }
      if (closed) return;

      const cursor =
        cursorRef.current.projectId === projectId ? cursorRef.current.seq : 0;
      const query = cursor > 0 ? `?lastEventId=${String(cursor)}` : "";
      const url = `${serverOrigin()}${projectPath(tenantId, projectId)}/stream${query}`;
      const es = new EventSource(url, {
        withCredentials: serverEventSourceCredentials(),
      });
      source = es;

      es.addEventListener("open", () => {
        if (closed) return;
        diagnosticLog.stream(projectId, "opened");
        attempt = 0;
        setDeltaState(null);
        invalidateProject();
        invalidateRoom();
      });

      const scheduleClearDelta = (seq: number) => {
        setDeltaState((prev) =>
          prev !== null && prev.session === streamSession
            ? {
                ...prev,
                clearAtSeq:
                  prev.clearAtSeq === undefined
                    ? seq
                    : Math.min(prev.clearAtSeq, seq),
              }
            : prev,
        );
      };

      es.addEventListener("status", (event: MessageEvent<string>) => {
        if (closed) return;
        const parsed = readJson(event.data, StatusPayload);
        if (parsed !== null) {
          advanceSeq(parsed.seq);
          if (parsed.status !== "working") scheduleClearDelta(parsed.seq);
        }
        invalidateConversation();
        invalidateRemoval();
      });

      es.addEventListener("plan.changed", (event: MessageEvent<string>) => {
        if (closed) return;
        const parsed = readJson(event.data, SeqPayload);
        if (parsed !== null) advanceSeq(parsed.seq);
        invalidatePlan();
      });

      es.addEventListener("message.created", (event: MessageEvent<string>) => {
        if (closed) return;
        const parsed = readJson(event.data, MessageCreatedPayload);
        if (parsed !== null) {
          advanceSeq(parsed.seq);
          if (parsed.role === "assistant") scheduleClearDelta(parsed.seq);
        }
        invalidateConversation();
      });

      es.addEventListener("message.delta", (event: MessageEvent<string>) => {
        if (closed) return;
        const parsed = readJson(event.data, MessageDeltaPayload);
        if (parsed === null) return;
        const text = parsed.text ?? "";
        const thinking = parsed.thinking ?? "";
        if (text === "" && thinking === "") return;
        setDeltaState({ session: streamSession, delta: { text, thinking } });
      });

      for (const name of [
        "question.opened",
        "question.answered",
        "question.withdrawn",
      ]) {
        es.addEventListener(name, (event: MessageEvent<string>) => {
          if (closed) return;
          const parsed = readJson(event.data, SeqPayload);
          if (parsed !== null) advanceSeq(parsed.seq);
          invalidateConversation();
          invalidatePlan();
        });
      }

      es.addEventListener("project.changed", () => {
        if (!closed) invalidateProject();
      });

      es.addEventListener("records.changed", (event: MessageEvent<string>) => {
        if (closed) return;
        const parsed = readJson(event.data, SeqPayload);
        if (parsed !== null) advanceSeq(parsed.seq);
        invalidateRoom();
        invalidateRemoval();
        void queryClient.invalidateQueries({
          queryKey: keys.projectValues.run(projectId),
        });
      });

      es.addEventListener("error", () => {
        if (closed) return;
        diagnosticLog.stream(projectId, "dropped");
        es.close();
        source = null;
        retryTimer = window.setTimeout(
          () => void connect(),
          backoffMs(attempt),
        );
        attempt += 1;
      });
    };

    void connect();

    return () => {
      closed = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      source?.close();
      diagnosticLog.stream(projectId, "closed");
    };
  }, [streamSession, projectId, queryClient]);

  const liveDelta =
    streamSession !== null &&
    deltaState?.session === streamSession &&
    (deltaState.clearAtSeq === undefined || initialSeq < deltaState.clearAtSeq)
      ? deltaState.delta
      : null;

  return { liveDelta };
}
