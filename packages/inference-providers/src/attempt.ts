// One HTTP request of a call: its own abort controller, the whole-call and silence timers, and the
// repetition watch that cuts a runaway stream short.
import type {
  Fetch,
  InferenceDelta,
} from "@corbits-experimental/core-adapter-kit";
import type { Failure, PortContext } from "@corbits-experimental/core-protocol";
import { repetitionWatch } from "./repetition.ts";
import type { Input, Output, WireCall } from "./wire.ts";

export type AttemptOutcome =
  | { readonly kind: "output"; readonly output: Output }
  | { readonly kind: "failure"; readonly error: Failure }
  | { readonly kind: "timeout"; readonly which: "total" | "inactivity" }
  | { readonly kind: "repetition" }
  | { readonly kind: "aborted"; readonly error: Failure };

export type AttemptOptions = {
  readonly wire: WireCall;
  readonly input: Input;
  readonly context: PortContext;
  readonly signal: AbortSignal;
  readonly fetch: Fetch;
  readonly timeouts: {
    readonly totalMs: number;
    readonly inactivityMs: number;
  };
  readonly resample: number;
  readonly emit: (delta: InferenceDelta) => void;
};

type Cut = "total" | "inactivity" | "repetition";

// The response body re-arms the silence timer on every chunk, so a model that streams slowly but
// steadily is never cut, and one that goes quiet mid-reply is.
function watchedBody(
  body: ReadableStream<Uint8Array>,
  touch: () => void,
): ReadableStream<Uint8Array> {
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        touch();
        controller.enqueue(chunk);
      },
    }),
  );
}

export async function runAttempt(
  options: AttemptOptions,
): Promise<AttemptOutcome> {
  const { timeouts, signal } = options;
  const controller = new AbortController();
  let cut: Cut | undefined;
  const stop = (why: Cut): void => {
    if (cut !== undefined) return;
    cut = why;
    controller.abort();
  };
  const total = setTimeout(() => {
    stop("total");
  }, timeouts.totalMs);
  let silence: ReturnType<typeof setTimeout> | undefined;
  const touch = (): void => {
    clearTimeout(silence);
    silence = setTimeout(() => {
      stop("inactivity");
    }, timeouts.inactivityMs);
  };
  // The silence timer starts with the response: time to first byte is bounded by the whole-call
  // timer alone, as a model may think before it answers anything.
  const fetch: Fetch = async (url, init) => {
    const response = await options.fetch(url, init);
    if (response.body === null) return response;
    touch();
    return new Response(watchedBody(response.body, touch), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };
  const watches = { text: repetitionWatch(), thinking: repetitionWatch() };
  const emit = (delta: InferenceDelta): void => {
    if (cut !== undefined) return;
    if (delta.type === "text" && watches.text(delta.text)) stop("repetition");
    else if (delta.type === "thinking" && watches.thinking(delta.thinking))
      stop("repetition");
    if (cut === undefined) options.emit(delta);
  };
  const combined = AbortSignal.any([signal, controller.signal]);
  try {
    const result = await options.wire({
      input: options.input,
      context: options.context,
      signal: combined,
      fetch,
      emit,
      resample: options.resample,
    });
    if (signal.aborted) {
      return {
        kind: "aborted",
        error: { message: "aborted", code: "aborted" },
      };
    }
    if (cut === "repetition") return { kind: "repetition" };
    if (cut !== undefined) return { kind: "timeout", which: cut };
    if (result.ok) return { kind: "output", output: result.output };
    return { kind: "failure", error: result.error };
  } finally {
    clearTimeout(total);
    clearTimeout(silence);
  }
}
