import { type } from "arktype";
import { Json } from "@corbits-builder/schemas/plugin-settings";
import { serverEventSourceCredentials, serverOrigin } from "./transport.ts";
import { openSharedEventSource } from "../lib/shared-event-source.ts";
import { readJson } from "../lib/json.ts";

// The fields this interface reads from the server's `InferenceEvent` stream variants; a frame
// carries more. A tool frame's `partial` is its output text, so it may be a string.
const RunStreamEvent = type({
  type: "string",
  "seq?": "number",
  "data?": {
    "partial?": type({
      "text?": "string",
      "thinking?": "string",
      toolCalls: type({
        "id?": "string",
        "name?": "string",
        "partialArguments?": "string",
      })
        .array()
        .default(() => []),
    }).or("string"),
    "callId?": "string",
    "name?": "string",
    "arguments?": Json,
  },
});
export type RunStreamEvent = typeof RunStreamEvent.infer;

/** An inference frame's partial message; a tool frame's text output is not one. */
export function partialOf(event: RunStreamEvent) {
  const partial = event.data?.partial;
  return typeof partial === "object" ? partial : undefined;
}

const MAX_BACKOFF_MS = 30_000;
const BASE_BACKOFF_MS = 1_000;

export function nextRunStreamBackoffMs(attempt: number): number {
  return Math.min(BASE_BACKOFF_MS * 2 ** attempt, MAX_BACKOFF_MS);
}

/** Fold one native frame into the in-progress assistant text. */
export function applyRunStreamEvent(
  live: string,
  event: RunStreamEvent,
): { live: string; refresh: boolean } {
  if (event.type === "inference.start") return { live: "", refresh: false };
  if (event.type === "inference.text.delta") {
    const text = partialOf(event)?.text;
    return {
      live: text !== undefined && text.length > 0 ? text : live,
      refresh: false,
    };
  }
  if (event.type === "inference.error") return { live: "", refresh: true };
  if (event.type === "inference.done") return { live, refresh: true };
  return { live, refresh: false };
}

export type RunStreamSource = {
  addEventListener(
    type: string,
    listener: (event: { data: string }) => void,
  ): void;
  close(): void;
};

export type SubscribeRunStreamDeps = {
  createEventSource: (url: string, withCredentials: boolean) => RunStreamSource;
  setTimeout: (callback: () => void, ms: number) => number;
  clearTimeout: (handle: number) => void;
};

const defaultDeps: SubscribeRunStreamDeps = {
  createEventSource: (url, withCredentials) =>
    openSharedEventSource(url, withCredentials),
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: (handle) => window.clearTimeout(handle),
};

export type RunStreamHandlers = {
  onEvent: (event: RunStreamEvent) => void;
  /** A `mail` or `status` frame: durable room state moved. */
  onChange?: () => void;
  /** The stream opened again after a drop or a hidden tab; frames in between were missed. */
  onReconnect?: () => void;
  /** The stream dropped. The run it named may have been replaced. */
  onError?: () => void;
};

export function subscribeWorkflowRun(
  tenantId: string,
  runId: string,
  handlers: RunStreamHandlers,
  deps: SubscribeRunStreamDeps = defaultDeps,
): { unsubscribe: () => void } {
  let closed = false;
  let opened = false;
  let attempt = 0;
  let source: RunStreamSource | null = null;
  let retryHandle: number | null = null;

  const connect = () => {
    if (closed) return;
    const url = `${serverOrigin()}/api/tenants/${encodeURIComponent(tenantId)}/workflows/runs/${encodeURIComponent(runId)}/stream`;
    const es = deps.createEventSource(url, serverEventSourceCredentials());
    source = es;
    es.addEventListener("open", () => {
      if (closed) return;
      attempt = 0;
      if (opened) handlers.onReconnect?.();
      opened = true;
    });
    es.addEventListener("run", (message) => {
      if (closed) return;
      const event = readJson(message.data, RunStreamEvent);
      if (event === null) return;
      handlers.onEvent(event);
    });
    for (const type of ["mail", "status"]) {
      es.addEventListener(type, () => {
        if (!closed) handlers.onChange?.();
      });
    }
    es.addEventListener("error", () => {
      if (closed) return;
      es.close();
      handlers.onError?.();
      const delay = nextRunStreamBackoffMs(attempt);
      attempt += 1;
      retryHandle = deps.setTimeout(connect, delay);
    });
  };

  connect();

  return {
    unsubscribe: () => {
      closed = true;
      if (retryHandle !== null) deps.clearTimeout(retryHandle);
      source?.close();
    },
  };
}
