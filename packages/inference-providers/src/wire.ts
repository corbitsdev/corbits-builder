// What one provider kind does for one HTTP request, below the retry, timeout and resampling
// loop that every kind shares (sampling.ts).
import type {
  Fetch,
  InferenceDelta,
} from "@corbits-experimental/core-adapter-kit";
import type {
  PortContext,
  PortInput,
  PortOutput,
  PortResult,
} from "@corbits-experimental/core-protocol";

export type Input = PortInput<"inference", "complete">;
export type Output = PortOutput<"inference", "complete">;
export type Json = Record<string, unknown>;

export type WireRequest = {
  readonly input: Input;
  readonly context: PortContext;
  readonly signal: AbortSignal;
  /** The watched transport of this attempt; a kind sends every request through it. */
  readonly fetch: Fetch;
  readonly emit: (delta: InferenceDelta) => void;
  /** 0 for the first sample of a call; a kind that takes `seed` or a presence penalty varies them above it. */
  readonly resample: number;
};

export type WireCall = (request: WireRequest) => Promise<PortResult<Output>>;

export const isJson = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A fetch that hands each JSON request body to `rewrite` before it is sent. */
export function rewritingBody(
  fetch: Fetch,
  rewrite: (body: Json) => Json,
): Fetch {
  return (url, init) => {
    if (typeof init?.body !== "string") return fetch(url, init);
    const body: unknown = JSON.parse(init.body);
    if (!isJson(body)) return fetch(url, init);
    return fetch(url, { ...init, body: JSON.stringify(rewrite(body)) });
  };
}

/** A fetch that edits the request headers before they are sent. */
export function rewritingHeaders(
  fetch: Fetch,
  rewrite: (headers: Headers) => void,
): Fetch {
  return (url, init) => {
    const headers = new Headers(init?.headers);
    rewrite(headers);
    return fetch(url, { ...init, headers });
  };
}

// Resampling varies these so a degenerate reply is not drawn again; the value of the penalty is
// the one that broke the loops seen in production.
export const RESAMPLE_PRESENCE_PENALTY = 0.5;

export const freshSeed = (): number => Math.floor(Math.random() * 2 ** 31);

/** The Chat Completions fields of a resample. */
export function resampleOptions(resample: number): Json {
  if (resample === 0) return {};
  return { seed: freshSeed(), presence_penalty: RESAMPLE_PRESENCE_PENALTY };
}

const TEXT_LIKE = /^(?:text\/[^;\s]+|application\/(?:[\w.+-]+\+)?json)$/iu;

export function isTextLikeMediaType(mediaType: string): boolean {
  const essence = mediaType.split(";")[0]?.trim() ?? "";
  return TEXT_LIKE.test(essence);
}
