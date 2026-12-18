import { type } from "arktype";
import { apiFetch } from "./transport.ts";

const DictationStatusSchema = type({
  ready: "boolean",
  cached: "boolean",
});

const SessionSchema = type({
  sessionId: "string",
});

const TranscriptSchema = type({
  text: "string",
});

function sessionPath(sessionId: string): string {
  return `/api/dictation/sessions/${encodeURIComponent(sessionId)}`;
}

async function postAudio(
  path: string,
  samples: Float32Array<ArrayBuffer> | undefined,
  signal?: AbortSignal,
): Promise<string> {
  const response = await apiFetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body:
      samples !== undefined && samples.length > 0
        ? samples.buffer
        : new ArrayBuffer(0),
    ...(signal ? { signal } : {}),
  });
  const parsed = TranscriptSchema(await response.json());
  if (parsed instanceof type.errors) {
    throw new Error(`Invalid dictation transcript response: ${parsed.summary}`);
  }
  return parsed.text;
}

export async function readDictationStatus(
  signal?: AbortSignal,
): Promise<typeof DictationStatusSchema.infer> {
  const response = await apiFetch(
    "/api/dictation/status",
    signal ? { signal } : {},
  );
  const parsed = DictationStatusSchema(await response.json());
  if (parsed instanceof type.errors) {
    throw new Error(`Invalid dictation status: ${parsed.summary}`);
  }
  return parsed;
}

export async function startDictationSession(
  signal?: AbortSignal,
): Promise<string> {
  const response = await apiFetch("/api/dictation/sessions", {
    method: "POST",
    ...(signal ? { signal } : {}),
  });
  const parsed = SessionSchema(await response.json());
  if (parsed instanceof type.errors) {
    throw new Error(`Invalid dictation session response: ${parsed.summary}`);
  }
  return parsed.sessionId;
}

export function sendDictationChunk(
  sessionId: string,
  samples: Float32Array<ArrayBuffer>,
  signal?: AbortSignal,
): Promise<string> {
  return postAudio(`${sessionPath(sessionId)}/chunk`, samples, signal);
}

export function finishDictationSession(
  sessionId: string,
  samples?: Float32Array<ArrayBuffer>,
  signal?: AbortSignal,
): Promise<string> {
  return postAudio(`${sessionPath(sessionId)}/finish`, samples, signal);
}

export async function cancelDictationSession(sessionId: string): Promise<void> {
  try {
    await apiFetch(sessionPath(sessionId), { method: "DELETE" });
  } catch {
    // Session already ended or server unreachable.
  }
}
