import { useCallback, useEffect, useRef, useState } from "react";
import { wording } from "../../config.ts";

type RecognitionResultEvent = {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
};

type RecognitionErrorEvent = {
  error: string;
  message?: string;
};

type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: RecognitionResultEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
};

type Recognizers = {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

const WAVE_BARS = 24;
const flatLevels = () => Array<number>(WAVE_BARS).fill(0);

function getRecognizer(): (new () => Recognition) | undefined {
  if (typeof window === "undefined") return undefined;
  const host = window as Recognizers;
  return host.SpeechRecognition ?? host.webkitSpeechRecognition;
}

/** Inserts dictated words at a captured selection range and returns the next value and caret. */
export function spliceDictation(
  before: string,
  after: string,
  words: string,
): { value: string; caret: number } {
  if (words === "") return { value: before + after, caret: before.length };
  const lead = /\S$/.test(before) ? " " : "";
  const trail = /^\S/.test(after) ? " " : "";
  const inserted = lead + words + trail;
  return {
    value: before + inserted + after,
    caret: before.length + inserted.length,
  };
}

/** Reports the microphone's level until `signal` aborts; a refused microphone only loses the waveform. */
async function sampleLevel(
  onLevel: (level: number) => void,
  signal: AbortSignal,
) {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    return;
  }
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    const power = samples.reduce((sum, sample) => sum + sample * sample, 0);
    onLevel(Math.min(1, Math.sqrt(power / samples.length) * 6));
  }, 50);
  const close = () => {
    clearInterval(timer);
    stream.getTracks().forEach((track) => track.stop());
    void context.close();
  };
  if (signal.aborted) close();
  else signal.addEventListener("abort", close);
}

function detachRecognition(recognition: Recognition) {
  recognition.onresult = null;
  recognition.onerror = null;
  recognition.onend = null;
}

function stopRecognition(
  active: Recognition | null,
  mode: "stop" | "abort" | "none",
) {
  if (active === null) return;
  detachRecognition(active);
  if (mode === "stop") {
    try {
      active.stop();
    } catch {
      active.abort();
    }
  } else if (mode === "abort") {
    try {
      active.abort();
    } catch {
      // Already ended.
    }
  }
}

function createConfiguredRecognition(
  Recognizer: new () => Recognition,
  box: HTMLTextAreaElement,
  handlers: {
    isCurrent: (recognition: Recognition) => boolean;
    onTranscript: (value: string, caret: number) => void;
    onStop: () => void;
    onRefusal: (message: string) => void;
  },
): Recognition {
  const recognition = new Recognizer();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = navigator.language;
  const startOffset = box.selectionStart ?? box.value.length;
  const endOffset = box.selectionEnd ?? startOffset;
  const before = box.value.slice(0, startOffset);
  const after = box.value.slice(endOffset);
  recognition.onresult = ({ results }) => {
    if (!handlers.isCurrent(recognition)) return;
    const words = Array.from(results, (result) => result[0]?.transcript.trim())
      .filter(Boolean)
      .join(" ");
    const { value, caret } = spliceDictation(before, after, words);
    handlers.onTranscript(value, caret);
  };
  recognition.onerror = ({ error, message }) => {
    if (!handlers.isCurrent(recognition)) return;
    handlers.onStop();
    if (error === "aborted" || error === "no-speech") return;
    handlers.onRefusal(
      wording.dictation.refused[error] ??
        wording.dictation.failed(error, message),
    );
  };
  recognition.onend = () => {
    if (handlers.isCurrent(recognition)) handlers.onStop();
  };
  return recognition;
}

function startRecognitionError(cause: unknown): string {
  return wording.dictation.failed(
    "start-failed",
    cause instanceof Error ? cause.message : undefined,
  );
}

function cancelCaretFrame(caretFrameRef: { current: number | null }) {
  if (caretFrameRef.current === null) return;
  cancelAnimationFrame(caretFrameRef.current);
  caretFrameRef.current = null;
}

function createSessionRecognition(args: {
  Recognizer: new () => Recognition;
  box: HTMLTextAreaElement;
  sessionId: number;
  sessionRef: { current: Recognition | null };
  sessionIdRef: { current: number };
  caretFrameRef: { current: number | null };
  onValueChange: (value: string) => void;
  onStop: () => void;
  onRefusal: (message: string) => void;
}): Recognition {
  const {
    Recognizer,
    box,
    sessionId,
    sessionRef,
    sessionIdRef,
    caretFrameRef,
    onValueChange,
    onStop,
    onRefusal,
  } = args;
  return createConfiguredRecognition(Recognizer, box, {
    isCurrent: (instance) =>
      sessionRef.current === instance && sessionIdRef.current === sessionId,
    onTranscript: (value, caret) => {
      if (sessionIdRef.current !== sessionId) return;
      onValueChange(value);
      cancelCaretFrame(caretFrameRef);
      caretFrameRef.current = requestAnimationFrame(() => {
        caretFrameRef.current = null;
        if (sessionIdRef.current !== sessionId) return;
        if (box.isConnected) box.setSelectionRange(caret, caret);
      });
    },
    onStop: () => {
      if (sessionIdRef.current === sessionId) onStop();
    },
    onRefusal: (message) => {
      if (sessionIdRef.current === sessionId) onRefusal(message);
    },
  });
}

export function useDictation({
  onValueChange,
  disabled,
}: {
  onValueChange: (value: string) => void;
  disabled: boolean;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<Recognition | null>(null);
  const sessionIdRef = useRef(0);
  const levelRef = useRef<AbortController | null>(null);
  const caretFrameRef = useRef<number | null>(null);
  const [listening, setListening] = useState(false);
  const [levels, setLevels] = useState(flatLevels);
  const [refusal, setRefusal] = useState<string | null>(null);

  const resetSession = useCallback((mode: "stop" | "abort" | "none") => {
    const active = sessionRef.current;
    sessionRef.current = null;
    sessionIdRef.current += 1;
    levelRef.current?.abort();
    levelRef.current = null;
    cancelCaretFrame(caretFrameRef);
    stopRecognition(active, mode);
    setListening(false);
    setLevels(flatLevels());
  }, []);

  const stop = useCallback(() => {
    if (sessionRef.current !== null) resetSession("abort");
  }, [resetSession]);

  useEffect(() => () => resetSession("abort"), [resetSession]);
  useEffect(() => {
    if (disabled && sessionRef.current !== null) resetSession("stop");
  }, [disabled, resetSession]);

  const start = () => {
    const Recognizer = getRecognizer();
    const box = wrapper.current?.querySelector("textarea") ?? null;
    if (Recognizer === undefined || box === null) return;
    if (sessionRef.current !== null) resetSession("abort");
    const sessionId = sessionIdRef.current + 1;
    sessionIdRef.current = sessionId;
    const level = new AbortController();
    const recognition = createSessionRecognition({
      Recognizer,
      box,
      sessionId,
      sessionRef,
      sessionIdRef,
      caretFrameRef,
      onValueChange,
      onStop: () => resetSession("none"),
      onRefusal: setRefusal,
    });
    sessionRef.current = recognition;
    levelRef.current = level;
    setRefusal(null);
    setListening(true);
    try {
      recognition.start();
    } catch (cause) {
      resetSession("none");
      setRefusal(startRecognitionError(cause));
      return;
    }
    void sampleLevel(
      (value) => setLevels((history) => [...history.slice(1), value]),
      level.signal,
    );
  };

  return {
    supported: getRecognizer() !== undefined,
    wrapper,
    listening,
    levels,
    refusal,
    stop,
    onToggle: listening ? () => resetSession("stop") : start,
  };
}
