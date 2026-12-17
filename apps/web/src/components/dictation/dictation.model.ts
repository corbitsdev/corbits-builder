import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { DictationState } from "@corbits/react-ui";
import { toast } from "sonner";
import {
  cancelDictationSession,
  finishDictationSession,
  readDictationStatus,
  sendDictationChunk,
  startDictationSession,
} from "../../api/dictation.ts";
import { ProductApiError, refusalBody } from "../../api/transport.ts";
import { parseRefusal } from "../../api/types.ts";
import { wording } from "../../config.ts";
import { typingField, type TypingField } from "../composer/typing-field.ts";
import {
  isAudioCaptureSupported,
  MAX_BATCH_SAMPLES,
  startAudioCapture,
  type CaptureHandle,
} from "./pcm-capture.ts";

type DictationSession = {
  id: number;
  box: TypingField;
  before: string;
  selected: string;
  after: string;
  applied: boolean;
  controller: AbortController;
  capture: CaptureHandle | null;
  serverSessionId: string | null;
  startTask: Promise<string> | null;
  chunkTask: Promise<void> | null;
  finalizing: boolean;
  timer: ReturnType<typeof setInterval> | null;
  toastId: string | number | null;
};

type PendingCaret = {
  sessionId: number;
  box: TypingField;
  caret: number;
};

const CHUNK_INTERVAL_MS = 600;
const MIN_CHUNK_SAMPLES = 3_200;

/** Attaches a late-resolved audio capture only while `session` is still active and not finalizing. */
export function bindResolvedCapture<
  T extends { capture: CaptureHandle | null; finalizing: boolean },
>(current: T | null, session: T, capture: CaptureHandle): boolean {
  if (current !== session || session.finalizing) {
    capture.stop();
    return false;
  }
  session.capture = capture;
  return true;
}

/** Inserts dictated words at a captured selection range and returns the next value and caret. */
export function spliceDictation(
  before: string,
  after: string,
  words: string,
  selected = "",
): { value: string; caret: number } {
  if (words === "") {
    return {
      value: before + selected + after,
      caret: before.length + selected.length,
    };
  }
  const lead = /\S$/.test(before) ? " " : "";
  const trail = /^\S/.test(after) ? " " : "";
  const inserted = lead + words + trail;
  return {
    value: before + inserted + after,
    caret: before.length + inserted.length,
  };
}

async function describeError(
  cause: unknown,
): Promise<{ denied: boolean; message: string }> {
  if (cause instanceof DOMException) {
    if (cause.name === "NotAllowedError") {
      return {
        denied: true,
        message: wording.dictation.refused["not-allowed"],
      };
    }
    if (cause.name === "NotFoundError") {
      return {
        denied: false,
        message: wording.dictation.refused["audio-capture"],
      };
    }
  }
  if (cause instanceof ProductApiError) {
    const { code, message } = parseRefusal(await refusalBody(cause));
    if (code === "dictation_unavailable") {
      return { denied: false, message: wording.dictation.refused.unavailable };
    }
    return {
      denied: false,
      message: wording.dictation.failed(message ?? cause.message),
    };
  }
  return {
    denied: false,
    message: wording.dictation.failed(
      cause instanceof Error ? cause.message : undefined,
    ),
  };
}

export function useDictation({
  onValueChange,
  onSubmit,
  disabled,
}: {
  onValueChange: (value: string) => void;
  onSubmit?: (() => void) | undefined;
  disabled: boolean;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<DictationSession | null>(null);
  const sessionIdRef = useRef(0);
  const pendingCaretRef = useRef<PendingCaret | null>(null);
  const pendingSubmitRef = useRef(false);
  const onValueChangeRef = useRef(onValueChange);
  const onSubmitRef = useRef(onSubmit);
  useLayoutEffect(() => {
    onValueChangeRef.current = onValueChange;
    onSubmitRef.current = onSubmit;
  }, [onValueChange, onSubmit]);
  const [state, setState] = useState<DictationState>("idle");
  const [finalizing, setFinalizing] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Restore caret synchronously after React commits controlled value updates from dictation.
  useLayoutEffect(() => {
    const pending = pendingCaretRef.current;
    if (pending === null) return;
    pendingCaretRef.current = null;
    if (sessionIdRef.current === pending.sessionId && pending.box.isConnected) {
      pending.box.setSelectionRange(pending.caret, pending.caret);
    }
  });

  // Fire queued submits only after finalization and React's state commit settle so onSubmit reads
  // the finalized transcript and nothing can overwrite the cleared composer afterward.
  useEffect(() => {
    if (
      !pendingSubmitRef.current ||
      finalizing ||
      state === "listening" ||
      sessionRef.current !== null
    ) {
      return;
    }
    pendingSubmitRef.current = false;
    onSubmitRef.current?.();
  }, [finalizing, state]);

  const applyTranscript = useCallback(
    (session: DictationSession, words: string) => {
      if (sessionIdRef.current !== session.id) return;
      session.applied = true;
      const { value, caret } = spliceDictation(
        session.before,
        session.after,
        words,
        session.selected,
      );
      if (!pendingSubmitRef.current) {
        if (session.box.value === value && session.box.isConnected) {
          session.box.setSelectionRange(caret, caret);
        } else {
          pendingCaretRef.current = {
            sessionId: session.id,
            box: session.box,
            caret,
          };
        }
      }
      onValueChangeRef.current(value);
    },
    [],
  );

  const abortSession = useCallback((nextState: DictationState = "idle") => {
    const active = sessionRef.current;
    sessionRef.current = null;
    sessionIdRef.current += 1;
    pendingCaretRef.current = null;
    pendingSubmitRef.current = false;
    if (active !== null) {
      if (active.timer !== null) clearInterval(active.timer);
      if (active.toastId !== null) toast.dismiss(active.toastId);
      active.capture?.stop();
      active.controller.abort();
      if (active.serverSessionId !== null) {
        void cancelDictationSession(active.serverSessionId);
      }
    }
    setSubmitting(false);
    setFinalizing(false);
    setState(nextState);
  }, []);

  const failSession = useCallback(
    async (session: DictationSession, cause: unknown) => {
      if (
        session.controller.signal.aborted ||
        sessionIdRef.current !== session.id
      ) {
        return;
      }
      const failure = await describeError(cause);
      if (sessionIdRef.current !== session.id) return;
      abortSession(failure.denied ? "denied" : "idle");
      toast.error(failure.message);
    },
    [abortSession],
  );

  const stop = useCallback(() => {
    if (sessionRef.current !== null) abortSession("idle");
  }, [abortSession]);

  const finish = useCallback(async () => {
    const active = sessionRef.current;
    if (active === null || active.finalizing) return;
    active.finalizing = true;
    if (active.timer !== null) {
      clearInterval(active.timer);
      active.timer = null;
    }
    active.capture?.stop();
    setFinalizing(true);

    try {
      const serverSessionId =
        active.serverSessionId ??
        (active.startTask !== null ? await active.startTask : null);
      if (sessionIdRef.current !== active.id || serverSessionId === null) {
        return;
      }
      if (active.chunkTask !== null) await active.chunkTask;
      if (sessionIdRef.current !== active.id) return;

      // Flush any >8s cold-start backlog in bounded <=512 KiB chunks before finishing.
      while (
        active.capture !== null &&
        active.capture.pendingCount() > MAX_BATCH_SAMPLES
      ) {
        await sendDictationChunk(
          serverSessionId,
          active.capture.drain(MAX_BATCH_SAMPLES),
          active.controller.signal,
        );
        if (sessionIdRef.current !== active.id) return;
      }

      const tail = active.capture?.drain(MAX_BATCH_SAMPLES);
      const text = await finishDictationSession(
        serverSessionId,
        tail !== undefined && tail.length > 0 ? tail : undefined,
        active.controller.signal,
      );
      if (sessionIdRef.current !== active.id) return;
      active.serverSessionId = null;
      if (text !== "" || active.applied) applyTranscript(active, text);
    } catch (cause) {
      await failSession(active, cause);
    } finally {
      if (active.toastId !== null) {
        toast.dismiss(active.toastId);
        active.toastId = null;
      }
      if (sessionRef.current === active) {
        sessionRef.current = null;
        setSubmitting(false);
        setFinalizing(false);
        setState("idle");
      }
    }
  }, [applyTranscript, failSession]);

  const submit = useCallback(() => {
    const active = sessionRef.current;
    if (active === null) {
      onSubmitRef.current?.();
      return;
    }
    if (active.serverSessionId === null) {
      abortSession("idle");
      onSubmitRef.current?.();
      return;
    }
    if (pendingSubmitRef.current) return;
    pendingSubmitRef.current = true;
    pendingCaretRef.current = null;
    setSubmitting(true);
    if (!active.finalizing) void finish();
  }, [abortSession, finish]);

  useEffect(() => () => abortSession("idle"), [abortSession]);
  useEffect(() => {
    if (disabled && sessionRef.current !== null) abortSession("idle");
  }, [disabled, abortSession]);

  const start = useCallback(async () => {
    const box = typingField(wrapper.current);
    if (!isAudioCaptureSupported() || box === null) return;
    if (sessionRef.current !== null) abortSession("idle");

    const sessionId = sessionIdRef.current + 1;
    sessionIdRef.current = sessionId;
    const startOffset = box.selectionStart ?? box.value.length;
    const endOffset = box.selectionEnd ?? startOffset;
    const session: DictationSession = {
      id: sessionId,
      box,
      before: box.value.slice(0, startOffset),
      selected: box.value.slice(startOffset, endOffset),
      after: box.value.slice(endOffset),
      applied: false,
      controller: new AbortController(),
      capture: null,
      serverSessionId: null,
      startTask: null,
      chunkTask: null,
      finalizing: false,
      timer: null,
      toastId: null,
    };
    sessionRef.current = session;
    setSubmitting(false);
    setFinalizing(false);
    setState("starting");

    session.startTask = (async () => {
      const status = await readDictationStatus(session.controller.signal);
      if (sessionIdRef.current !== session.id) return "";
      if (!status.ready && !status.cached) {
        session.toastId = toast.loading(wording.dictation.downloading);
      }
      const serverSessionId = await startDictationSession(
        session.controller.signal,
      );
      if (sessionIdRef.current !== session.id) {
        void cancelDictationSession(serverSessionId);
        return "";
      }
      session.serverSessionId = serverSessionId;
      if (session.toastId !== null) {
        toast.dismiss(session.toastId);
        session.toastId = null;
      }
      return serverSessionId;
    })();

    void (async () => {
      try {
        await session.startTask;
      } catch (cause) {
        await failSession(session, cause);
      }
    })();

    try {
      const capture = await startAudioCapture(session.controller.signal, () => {
        if (sessionRef.current === session) void finish();
      });
      if (!bindResolvedCapture(sessionRef.current, session, capture)) {
        return;
      }
      setState("listening");
      session.timer = setInterval(() => {
        if (
          sessionIdRef.current !== session.id ||
          session.finalizing ||
          session.serverSessionId === null ||
          session.chunkTask !== null ||
          capture.pendingCount() < MIN_CHUNK_SAMPLES
        ) {
          return;
        }
        const activeServerId = session.serverSessionId;
        session.chunkTask = (async () => {
          try {
            while (
              sessionIdRef.current === session.id &&
              !session.finalizing &&
              capture.pendingCount() >= MIN_CHUNK_SAMPLES
            ) {
              const delta = capture.drain(MAX_BATCH_SAMPLES);
              if (delta.length === 0) break;
              const text = await sendDictationChunk(
                activeServerId,
                delta,
                session.controller.signal,
              );
              if (
                sessionIdRef.current === session.id &&
                !session.finalizing &&
                text !== ""
              ) {
                applyTranscript(session, text);
              }
            }
          } catch (cause) {
            await failSession(session, cause);
          } finally {
            session.chunkTask = null;
          }
        })();
      }, CHUNK_INTERVAL_MS);
    } catch (cause) {
      await failSession(session, cause);
    }
  }, [abortSession, applyTranscript, failSession, finish]);

  const onToggle = useCallback(() => {
    if (finalizing || submitting) return;
    if (state === "listening") void finish();
    else if (state === "starting") abortSession("idle");
    else void start();
  }, [abortSession, finalizing, finish, start, state, submitting]);

  return {
    supported: isAudioCaptureSupported(),
    wrapper,
    state,
    finalizing,
    submitting,
    active: state === "listening" || finalizing,
    stop,
    submit,
    onToggle,
  };
}
