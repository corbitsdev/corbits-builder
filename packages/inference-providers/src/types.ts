// The Builder types of the provider port, apart from `createProvider` so the package's own modules
// read them without a cycle through the dispatch.
import type { InferenceDelta } from "@corbits-experimental/core-adapter-kit";
import type {
  InferenceOptions,
  PortContext,
  PortInput,
  PortOutput,
  PortResult,
} from "@corbits-experimental/core-protocol";

export type ProviderKind =
  | "anthropic"
  | "openai-compatible"
  | "openai-responses"
  | "codex"
  | "xai"
  | "google-genai";

export type Effort = NonNullable<InferenceOptions["effort"]>;

export type ModelFailureCode =
  | "model-timeout"
  | "model-unavailable"
  | "model-unauthorized"
  | "model-quota"
  | "degenerate-turn"
  | "cut-off-turn"
  | "protocol-mismatch"
  | "context-overflow";

/**
 * A provider's prompt cache: the prompt size past which a request costs more than a compacted one,
 * and how long a cached prompt lives at the default retention.
 */
export type PromptCache = {
  readonly softCapTokens: number;
  readonly ttlMs: number;
};

export type ProviderBinding = {
  readonly kind: ProviderKind;
  readonly baseUrl?: string;
  readonly model: string;
  /** Material held in memory for this call only; never logged. */
  readonly credential:
    | { readonly type: "api-key"; readonly value: string }
    | {
        readonly type: "bearer";
        readonly value: string;
        readonly accountId?: string;
      }
    | { readonly type: "none" };
  /** `maxOutputTokens` is the cap every request of this call is sent, its role's budget on the model. */
  readonly limits: {
    readonly contextTokens: number;
    readonly maxOutputTokens: number;
    /** The provider's prompt cache for the model; absent when it keeps none. */
    readonly promptCache?: PromptCache;
  };
  /** Sent when the role's budget names one and the model takes it; otherwise none is sent. */
  readonly temperature?: number;
  /** The effort the call reasons at, when the model takes one; otherwise none is sent. */
  readonly effort?: Effort;
  /** The lower effort a routine turn reasons at, when the model takes one below `effort`. */
  readonly routineEffort?: Effort;
  readonly timeouts: {
    readonly totalMs: number;
    readonly inactivityMs: number;
  };
  readonly retry: {
    readonly backoffMs: readonly number[];
    readonly budgetMs: number;
    readonly maxRetryAfterMs: number;
  };
  readonly resample: {
    readonly attempts: number;
    readonly repetitionRatio: number;
  };
};

/** `attempt` is the port's own resample ordinal within one call; a new attempt restarts the partial. */
export type OnDelta = (delta: InferenceDelta, attempt: number) => void;

/** Seam-internal: Core's inference port with a delta callback per call. */
export interface Provider {
  complete(
    input: PortInput<"inference", "complete">,
    context: PortContext,
    signal: AbortSignal,
    onDelta: OnDelta,
  ): Promise<PortResult<PortOutput<"inference", "complete">>>;
}
