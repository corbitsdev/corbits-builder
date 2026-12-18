// Test support: a transport that answers from recorded responses and keeps what it was sent, and
// a provider call that collects its deltas.
import type {
  Fetch,
  InferenceDelta,
} from "@corbits-experimental/core-adapter-kit";
import type {
  BlobDescriptor,
  PortContext,
  PortResult,
  Turn,
} from "@corbits-experimental/core-protocol";
import type { Provider, ProviderBinding, ProviderKind } from "../types.ts";
import type { Input, Json, Output } from "../wire.ts";

export type Sent = {
  readonly url: string;
  readonly headers: Headers;
  readonly body: Json;
};

/** A `data:` line per event, as a Server-Sent Events body. */
export function sse(events: readonly unknown[], done = false): string {
  const lines = events.map((event) => `data: ${JSON.stringify(event)}\n\n`);
  return lines.join("") + (done ? "data: [DONE]\n\n" : "");
}

export const streamed =
  (body: string): Answer =>
  () =>
    new Response(body, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });

/** A body that sends `first`, then nothing until the request is aborted. */
export function stalled(first: string, signal: AbortSignal): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(first));
      signal.addEventListener("abort", () => {
        controller.error(new DOMException("aborted", "AbortError"));
      });
    },
  });
  return new Response(body, { status: 200 });
}

/** A response for one request, made fresh each time it is sent. */
export type Answer = (signal: AbortSignal) => Response | Promise<Response>;

/** Answers the requests in order from `answers`, the last one again once they run out. */
export function replay(answers: readonly Answer[]): {
  fetch: Fetch;
  sent: Sent[];
} {
  const sent: Sent[] = [];
  const fetch: Fetch = async (url, init) => {
    const body: unknown =
      typeof init?.body === "string" ? JSON.parse(init.body) : {};
    sent.push({ url, headers: new Headers(init?.headers), body: body as Json });
    const answer = answers[Math.min(sent.length - 1, answers.length - 1)];
    if (answer === undefined) throw new Error("no answer recorded");
    const signal = init?.signal ?? new AbortController().signal;
    return answer(signal);
  };
  return { fetch, sent };
}

export const BLOB = "b-0123456789abcdef";

export function context(
  blobs: Readonly<Record<string, string>> = {},
): PortContext {
  return {
    runId: "r-test",
    intentId: "i-test",
    directorRef: "coordinator",
    bytes: {
      open: (descriptor: BlobDescriptor) => {
        const text = blobs[descriptor.blob];
        if (text === undefined)
          return Promise.reject(new Error("no such blob"));
        return Promise.resolve(new Response(text).body ?? new ReadableStream());
      },
    },
  } as PortContext;
}

export function binding(
  kind: ProviderKind,
  overrides: Partial<ProviderBinding> = {},
): ProviderBinding {
  return {
    kind,
    model: "test-model",
    credential: { type: "api-key", value: "sk-test-secret" },
    limits: { contextTokens: 200_000, maxOutputTokens: 4000 },
    timeouts: { totalMs: 5000, inactivityMs: 5000 },
    retry: { backoffMs: [1, 1, 1], budgetMs: 60_000, maxRetryAfterMs: 60_000 },
    resample: { attempts: 2, repetitionRatio: 0.2 },
    ...overrides,
  };
}

const AT = "2026-12-14T00:00:00.000Z";

export const userTurn = (text: string): Turn => ({
  role: "user",
  content: [{ type: "text", text }],
  at: AT,
});

export function request(overrides: Partial<Input> = {}): Input {
  return {
    source: { sourceId: "role/coder" },
    turns: [userTurn("Hello")],
    tools: [],
    ...overrides,
  };
}

export type Called = {
  readonly result: PortResult<Output>;
  readonly deltas: readonly (readonly [InferenceDelta, number])[];
};

export async function call(
  provider: Provider,
  input: Input = request(),
  ctx: PortContext = context(),
  signal: AbortSignal = new AbortController().signal,
): Promise<Called> {
  const deltas: (readonly [InferenceDelta, number])[] = [];
  const result = await provider.complete(
    input,
    ctx,
    signal,
    (delta, attempt) => {
      deltas.push([delta, attempt]);
    },
  );
  return { result, deltas };
}

/** The tool-call deltas of one attempt, joined per call id. */
export function callArguments(
  deltas: Called["deltas"],
  attempt = 0,
): Record<string, { name: string; json: string; opened: number }> {
  const calls: Record<string, { name: string; json: string; opened: number }> =
    {};
  for (const [delta, at] of deltas) {
    if (at !== attempt || delta.type !== "tool_call") continue;
    const entry = (calls[delta.id] ??= {
      name: delta.name,
      json: "",
      opened: 0,
    });
    if (delta.argumentsJson === "") entry.opened += 1;
    entry.json += delta.argumentsJson;
  }
  return calls;
}

export function textOf(deltas: Called["deltas"], attempt = 0): string {
  return deltas
    .filter(([delta, at]) => at === attempt && delta.type === "text")
    .map(([delta]) => (delta.type === "text" ? delta.text : ""))
    .join("");
}

export function outputOf(result: PortResult<Output>): Output {
  if (!result.ok)
    throw new Error(`call failed: ${JSON.stringify(result.error)}`);
  return result.output;
}
