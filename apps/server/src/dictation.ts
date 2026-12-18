import { join } from "node:path";
import { personOf } from "./auth/auth.ts";
import {
  json,
  readBinaryBody,
  Refused,
  refuse,
  requireParam,
  type Router,
} from "./auth/router.ts";
import type { Store } from "./db/store.ts";
import type {
  WorkerMessage,
  WorkerRequest,
  WorkerResponse,
} from "./dictation-worker.ts";

export type DictationHandle = {
  close(): void;
};

type ActiveSession = {
  id: string;
  ownerId: string;
  started: boolean;
  totalSamples: number;
  pendingChunks: number;
  finalizing: boolean;
  idleTimer: ReturnType<typeof setTimeout> | undefined;
  wallTimer: ReturnType<typeof setTimeout> | undefined;
};

type PendingCall = {
  timer: ReturnType<typeof setTimeout>;
  resolve: (response: WorkerResponse) => void;
  reject: (cause: unknown) => void;
};

const SAMPLE_RATE = 16_000;
const MAX_CHUNK_BYTES = 512 * 1024;
const MAX_PENDING_CHUNKS = 2;
const MAX_SESSION_SAMPLES = SAMPLE_RATE * 240;
const SESSION_FIRST_CHUNK_GRACE_MS = 120_000;
const SESSION_IDLE_MS = 30_000;
const SESSION_WALL_MS = 260_000;
const START_TIMEOUT_MS = 600_000;
const WORKER_CALL_TIMEOUT_MS = 15_000;
const WORKER_IDLE_MS = 900_000;
const MODEL_DIRECTORY = join("models", "moonshine", "tiny-streaming-en");
const WORKER_URL = new URL("./dictation-worker.ts", import.meta.url).href;

export async function readAudioChunk(
  request: Request,
  options: { allowEmpty?: boolean } = {},
): Promise<Float32Array<ArrayBuffer>> {
  const bytes = await readBinaryBody(request, {
    mediaType: "application/octet-stream",
    maxBytes: MAX_CHUNK_BYTES,
    signal: request.signal,
  });
  if (bytes.byteLength === 0) {
    if (options.allowEmpty === true) return new Float32Array(0);
    throw new Refused(
      400,
      "invalid_audio",
      "Audio chunk must be non-empty 16 kHz mono 32-bit float PCM.",
    );
  }
  if (bytes.byteLength % Float32Array.BYTES_PER_ELEMENT !== 0) {
    throw new Refused(
      400,
      "invalid_audio",
      "Audio chunk byte length must be a multiple of 4 (32-bit float PCM).",
    );
  }
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}

function waitWithAbort<T>(task: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) return task;
  if (signal.aborted) {
    return Promise.reject(
      new DOMException("The request was aborted.", "AbortError"),
    );
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () =>
      reject(new DOMException("The request was aborted.", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    void (async () => {
      try {
        const result = await task;
        signal.removeEventListener("abort", onAbort);
        resolve(result);
      } catch (cause) {
        signal.removeEventListener("abort", onAbort);
        reject(cause);
      }
    })();
  });
}

function workerFailure(
  response: Extract<WorkerResponse, { ok: false }>,
): Response {
  return refuse(
    response.code === "session_not_found" ? 404 : 503,
    response.code,
    response.code === "session_not_found"
      ? response.message
      : "Local voice model could not be loaded.",
  );
}

function createDictationCoordinator(dataDirectory: string) {
  const modelDir = join(dataDirectory, MODEL_DIRECTORY);
  const pendingCalls = new Map<number, PendingCall>();
  const inFlightStarts = new Set<Promise<WorkerResponse>>();
  let worker: Worker | undefined;
  let workerIdleTimer: ReturnType<typeof setTimeout> | undefined;
  let nextId = 1;
  let activeSession: ActiveSession | undefined;
  let modelReady = false;
  let modelCached = false;
  let disposed = false;

  function scheduleWorkerIdleReclaim(): void {
    if (workerIdleTimer !== undefined) {
      clearTimeout(workerIdleTimer);
      workerIdleTimer = undefined;
    }
    if (
      worker === undefined ||
      activeSession !== undefined ||
      pendingCalls.size > 0
    ) {
      return;
    }
    workerIdleTimer = setTimeout(() => {
      if (activeSession === undefined && pendingCalls.size === 0) {
        resetWorker(new Error("Dictation worker reclaimed after idle period."));
      }
    }, WORKER_IDLE_MS);
  }

  function clearSession(session: ActiveSession): void {
    if (session.idleTimer !== undefined) clearTimeout(session.idleTimer);
    if (session.wallTimer !== undefined) clearTimeout(session.wallTimer);
    session.idleTimer = undefined;
    session.wallTimer = undefined;
    if (activeSession === session) {
      activeSession = undefined;
      scheduleWorkerIdleReclaim();
    }
  }

  function resetWorker(reason: Error): void {
    if (workerIdleTimer !== undefined) {
      clearTimeout(workerIdleTimer);
      workerIdleTimer = undefined;
    }
    if (worker !== undefined) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      worker = undefined;
    }
    if (activeSession !== undefined) clearSession(activeSession);
    inFlightStarts.clear();
    modelReady = false;
    modelCached = false;
    for (const [, pending] of pendingCalls) {
      clearTimeout(pending.timer);
      pending.reject(reason);
    }
    pendingCalls.clear();
  }

  function callWorker(
    message: WorkerMessage,
    timeoutMs: number,
  ): Promise<WorkerResponse> {
    if (disposed) {
      return Promise.reject(new Error("Dictation service is closed."));
    }
    if (workerIdleTimer !== undefined) {
      clearTimeout(workerIdleTimer);
      workerIdleTimer = undefined;
    }
    if (worker === undefined) {
      const spawned = new Worker(WORKER_URL);
      spawned.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const response = event.data;
        const pending = pendingCalls.get(response.id);
        if (pending === undefined) return;
        pendingCalls.delete(response.id);
        clearTimeout(pending.timer);
        pending.resolve(response);
        if (!response.ok && response.fatal === true) {
          resetWorker(new Error(response.message));
        } else {
          scheduleWorkerIdleReclaim();
        }
      };
      spawned.onerror = (event) => {
        resetWorker(
          new Error(
            event.message || "Local dictation worker stopped unexpectedly.",
          ),
        );
      };
      worker = spawned;
    }
    const id = nextId;
    nextId += 1;
    const payload: WorkerRequest = { ...message, id };
    const transfer: ArrayBuffer[] =
      (message.type === "chunk" || message.type === "finish") &&
      message.samples !== undefined
        ? [message.samples.buffer]
        : [];
    return new Promise<WorkerResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingCalls.delete(id);
        const failure = new Error("Local dictation worker timed out.");
        resetWorker(failure);
        reject(failure);
      }, timeoutMs);
      pendingCalls.set(id, { timer, resolve, reject });
      worker?.postMessage(payload, transfer);
    });
  }

  async function cancelInWorker(sessionId: string): Promise<void> {
    if (worker === undefined) return;
    try {
      const timeoutMs =
        inFlightStarts.size > 0 ? START_TIMEOUT_MS : WORKER_CALL_TIMEOUT_MS;
      await callWorker({ type: "cancel", sessionId }, timeoutMs);
    } catch {
      // Worker already closed or reset.
    }
  }

  function startWallTimer(session: ActiveSession): void {
    if (session.wallTimer !== undefined) return;
    session.wallTimer = setTimeout(() => {
      if (activeSession !== session) return;
      clearSession(session);
      void cancelInWorker(session.id);
    }, SESSION_WALL_MS);
  }

  function touchIdleTimer(
    session: ActiveSession,
    timeoutMs = SESSION_IDLE_MS,
  ): void {
    if (session.idleTimer !== undefined) clearTimeout(session.idleTimer);
    session.idleTimer = setTimeout(() => {
      if (activeSession !== session) return;
      clearSession(session);
      void cancelInWorker(session.id);
    }, timeoutMs);
  }

  async function status(signal?: AbortSignal): Promise<Response> {
    if (signal?.aborted) {
      throw new DOMException("The request was aborted.", "AbortError");
    }
    if (inFlightStarts.size > 0) {
      return json({
        ready: modelReady,
        cached: modelCached,
      });
    }
    const result = await waitWithAbort(
      callWorker({ type: "status", modelDir }, WORKER_CALL_TIMEOUT_MS),
      signal,
    );
    if (!result.ok) return workerFailure(result);
    modelReady = result.ready ?? false;
    modelCached = result.cached ?? false;
    return json({
      ready: modelReady,
      cached: modelCached,
    });
  }

  async function startSession(
    ownerId: string,
    signal?: AbortSignal,
  ): Promise<Response> {
    if (signal?.aborted) {
      throw new DOMException("The request was aborted.", "AbortError");
    }
    if (activeSession !== undefined) {
      if (activeSession.ownerId !== ownerId) {
        return refuse(
          429,
          "dictation_busy",
          "Another dictation session is already active.",
        );
      }
      // Same authenticated owner starting a fresh session replaces their previous one.
      const previous = activeSession;
      clearSession(previous);
      if (previous.started) {
        void cancelInWorker(previous.id);
      }
    }
    const sessionId = crypto.randomUUID();
    const session: ActiveSession = {
      id: sessionId,
      ownerId,
      started: false,
      totalSamples: 0,
      pendingChunks: 0,
      finalizing: false,
      idleTimer: undefined,
      wallTimer: undefined,
    };
    activeSession = session;
    const startTask = callWorker(
      { type: "start", sessionId, modelDir },
      START_TIMEOUT_MS,
    );
    inFlightStarts.add(startTask);
    void (async () => {
      try {
        const result = await startTask;
        inFlightStarts.delete(startTask);
        if (result.ok) {
          modelReady = true;
          modelCached = true;
          if (activeSession === session) {
            session.started = true;
          } else {
            void cancelInWorker(sessionId);
          }
        }
      } catch {
        inFlightStarts.delete(startTask);
      }
    })();

    try {
      const response = await waitWithAbort(startTask, signal);
      if (!response.ok) {
        clearSession(session);
        return workerFailure(response);
      }
      if (activeSession !== session) {
        return refuse(
          404,
          "session_not_found",
          "Dictation session was canceled.",
        );
      }
      session.started = true;
      // Wait for mic permission and first audio chunk before enforcing chunk idle and wall caps.
      touchIdleTimer(session, SESSION_FIRST_CHUNK_GRACE_MS);
      return json({ sessionId });
    } catch (cause) {
      clearSession(session);
      throw cause;
    }
  }

  async function submitAudio(
    mode: "chunk" | "finish",
    sessionId: string,
    ownerId: string,
    request: Request,
  ): Promise<Response> {
    const session = activeSession;
    if (
      session === undefined ||
      !session.started ||
      session.finalizing ||
      session.id !== sessionId ||
      session.ownerId !== ownerId
    ) {
      return refuse(
        404,
        "session_not_found",
        "Dictation session is not active.",
      );
    }
    if (session.pendingChunks >= MAX_PENDING_CHUNKS) {
      return refuse(
        429,
        "dictation_busy",
        "Too many audio chunks are queued for transcription.",
      );
    }
    session.pendingChunks += 1;
    if (mode === "finish") {
      session.finalizing = true;
    }
    let handedToWorker = false;
    try {
      const samples = await readAudioChunk(request, {
        allowEmpty: mode === "finish",
      });
      if (
        activeSession !== session ||
        (mode === "chunk" && session.finalizing)
      ) {
        return refuse(
          404,
          "session_not_found",
          "Dictation session is no longer active.",
        );
      }
      if (session.totalSamples + samples.length > MAX_SESSION_SAMPLES) {
        if (mode === "finish") {
          clearSession(session);
          void cancelInWorker(sessionId);
        }
        return refuse(
          413,
          "payload_too_large",
          "Audio recording exceeds the maximum allowed duration.",
        );
      }
      session.totalSamples += samples.length;
      if (mode === "chunk") {
        startWallTimer(session);
        touchIdleTimer(session);
      } else {
        if (session.idleTimer !== undefined) {
          clearTimeout(session.idleTimer);
          session.idleTimer = undefined;
        }
        if (session.wallTimer !== undefined) {
          clearTimeout(session.wallTimer);
          session.wallTimer = undefined;
        }
      }
      // Release admission slot only when the worker finishes, never on early client disconnect.
      const message: WorkerMessage =
        mode === "chunk"
          ? { type: "chunk", sessionId, samples }
          : samples.length > 0
            ? { type: "finish", sessionId, samples }
            : { type: "finish", sessionId };
      const workerTask = callWorker(message, WORKER_CALL_TIMEOUT_MS);
      handedToWorker = true;
      void (async () => {
        try {
          await workerTask;
        } catch {
          // Caller handles worker failure.
        } finally {
          session.pendingChunks = Math.max(0, session.pendingChunks - 1);
          if (mode === "finish") clearSession(session);
        }
      })();
      const response = await waitWithAbort(workerTask, request.signal);
      if (!response.ok) return workerFailure(response);
      if (
        mode === "chunk" &&
        activeSession === session &&
        !session.finalizing
      ) {
        touchIdleTimer(session);
      }
      return json({ text: response.text ?? "" });
    } catch (cause) {
      if (mode === "finish") {
        clearSession(session);
        void cancelInWorker(sessionId);
      }
      throw cause;
    } finally {
      if (!handedToWorker) {
        session.pendingChunks = Math.max(0, session.pendingChunks - 1);
        if (mode === "finish") clearSession(session);
      }
    }
  }

  async function cancelSession(
    sessionId: string,
    ownerId: string,
  ): Promise<Response> {
    if (
      activeSession !== undefined &&
      activeSession.id === sessionId &&
      activeSession.ownerId === ownerId
    ) {
      const session = activeSession;
      clearSession(session);
      if (session.started) {
        await cancelInWorker(sessionId);
      }
    }
    return new Response(null, { status: 204 });
  }

  function close(): void {
    disposed = true;
    resetWorker(new Error("Dictation service closed."));
  }

  return { status, startSession, submitAudio, cancelSession, close };
}

function guarded(
  store: Store,
  handler: (
    ownerId: string,
    request: Request,
    params: Record<string, string>,
  ) => Promise<Response>,
) {
  return async (request: Request, params: Record<string, string>) => {
    const person = personOf(store, request);
    if (!person) return refuse(401, "unauthenticated", "Sign in first.");
    try {
      return await handler(person.id, request, params);
    } catch (cause) {
      if (cause instanceof Refused) throw cause;
      if (cause instanceof DOMException && cause.name === "AbortError") {
        return refuse(499, "aborted", "Request aborted.");
      }
      return refuse(
        503,
        "dictation_unavailable",
        "Local voice model could not be loaded.",
      );
    }
  };
}

/** Mounts authenticated streaming dictation routes backed by an isolated Moonshine WASM worker. */
export function mountDictation(
  router: Router,
  store: Store,
  dataDirectory: string,
): DictationHandle {
  const coordinator = createDictationCoordinator(dataDirectory);

  router.get(
    "/api/dictation/status",
    guarded(store, (_ownerId, request) => coordinator.status(request.signal)),
  );
  router.post(
    "/api/dictation/sessions",
    guarded(store, (ownerId, request) =>
      coordinator.startSession(ownerId, request.signal),
    ),
  );
  router.post(
    "/api/dictation/sessions/:sessionId/chunk",
    guarded(store, (ownerId, request, params) =>
      coordinator.submitAudio(
        "chunk",
        requireParam(params, "sessionId"),
        ownerId,
        request,
      ),
    ),
  );
  router.post(
    "/api/dictation/sessions/:sessionId/finish",
    guarded(store, (ownerId, request, params) =>
      coordinator.submitAudio(
        "finish",
        requireParam(params, "sessionId"),
        ownerId,
        request,
      ),
    ),
  );
  router.delete(
    "/api/dictation/sessions/:sessionId",
    guarded(store, (ownerId, _request, params) =>
      coordinator.cancelSession(requireParam(params, "sessionId"), ownerId),
    ),
  );

  return { close: coordinator.close };
}
