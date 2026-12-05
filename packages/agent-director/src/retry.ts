import type {
  InferenceError,
  ReactorAction,
  ReactorDirector,
  RetryPolicy,
} from "@intx/types/runtime";
import {
  REPETITION_ABORT,
  type Timeouts,
} from "@corbits-builder/schemas/models";

// What a run fails with when the provider refuses its sign-in; the hub reads it back from the run.
export const SIGN_IN_REJECTED = "model_credentials_rejected:";

export type FailureReplyKey =
  | InferenceError["category"]
  | "sign_in_rejected"
  | "repeated";

export type FailureReplies = Readonly<Record<FailureReplyKey, string>>;

const DEFAULT_MODEL_CALL_FAILED =
  "The model call failed, so I could not answer. Send your message again.";

export const DEFAULT_FAILURE_REPLIES: FailureReplies = {
  repeated:
    "The model kept repeating itself, so I stopped it. Send your message again.",
  sign_in_rejected:
    "Your model provider rejected its sign-in, so I could not answer. Reconnect the provider in Settings, Providers, then send your message again.",
  credential_failure:
    "Your model provider refused access to this model. Choose a model your account can use in Settings, then send your message again.",
  quota_exhausted:
    "Your model provider says a usage or rate limit is reached, so I could not answer. Wait a moment and send your message again, or check your plan with the provider.",
  retryable:
    "The model provider could not be reached or had a problem, so I could not answer. Send your message again; if it keeps failing, check the provider in Settings, Providers.",
  context_overflow:
    "This conversation has grown past what the model can read at once, so I could not answer. Start a new project or ask for a shorter task.",
  fatal: DEFAULT_MODEL_CALL_FAILED,
  aborted: DEFAULT_MODEL_CALL_FAILED,
  timeout: DEFAULT_MODEL_CALL_FAILED,
  protocol_mismatch: DEFAULT_MODEL_CALL_FAILED,
};

const TRANSIENT_ERRORS: ReadonlySet<InferenceError["category"]> = new Set([
  "retryable",
  "timeout",
  "quota_exhausted",
]);
// OpenAI Responses surfaces transient server SSE error events as protocol_mismatch with "<provider>: stream error".
const RETRYABLE_STREAM_ERROR = /^[a-z0-9_-]+: stream error$/i;
const RETRY_DELAYS_MS = [2_000, 8_000, 30_000];
const TIMEOUT_RETRIES = 1;
// Each timed-out attempt already waited minutes, and every model source the reactor fails over to
// starts its own retries, so one call stops retrying after this long.
const RETRY_BUDGET_MS = 5 * 60_000;
const MAX_RETRY_AFTER_MS = 60_000;

const isRetryableStreamError = (error: InferenceError): boolean =>
  error.category === "protocol_mismatch" &&
  RETRYABLE_STREAM_ERROR.test(error.message);

const isTransientError = (error: InferenceError): boolean =>
  TRANSIENT_ERRORS.has(error.category) || isRetryableStreamError(error);

const backoffRetryPolicy: RetryPolicy = ({ error, attempt, elapsedMs }) => {
  const delayMs = RETRY_DELAYS_MS[attempt - 1];
  const { retryAfterMs } = error;
  if (
    !isTransientError(error) ||
    delayMs === undefined ||
    (error.category === "timeout" && attempt > TIMEOUT_RETRIES) ||
    (error.category !== "timeout" && elapsedMs > RETRY_BUDGET_MS) ||
    (retryAfterMs !== undefined && retryAfterMs > MAX_RETRY_AFTER_MS)
  ) {
    return { kind: "abort" };
  }
  if (retryAfterMs === undefined) return { kind: "retry", delayMs };
  return { kind: "retry", delayMs: Math.max(delayMs, retryAfterMs) };
};

function attachBackoff(
  action: ReactorAction,
  timeouts: Timeouts,
): ReactorAction {
  if (action.type !== "infer") return action;
  return {
    ...action,
    options: {
      ...action.options,
      retryPolicy: backoffRetryPolicy,
      ...timeouts,
    },
  };
}

// Wraps a director so every inference retries with backoffRetryPolicy and configured timeouts.
export function withRetryPolicy(
  director: ReactorDirector,
  failRun: boolean,
  timeouts: Timeouts,
  failureReplies: FailureReplies = DEFAULT_FAILURE_REPLIES,
): ReactorDirector {
  return {
    decide: async (event, state, caps) => {
      // Interchange files a 403 as a credential failure too; only a 401 refuses the sign-in itself.
      const signInRejected =
        event.type === "inference.error" &&
        event.error.category === "credential_failure" &&
        event.error.statusCode === 401;
      if (
        failRun &&
        event.type === "inference.error" &&
        (isTransientError(event.error) || signInRejected)
      ) {
        if (event.error.category === "timeout") {
          throw new Error(`model_timed_out: ${event.error.message}`);
        }
        if (signInRejected) {
          throw new Error(`${SIGN_IN_REJECTED} ${event.error.message}`);
        }
        throw new Error(
          `model_unavailable: ${event.error.category}: ${event.error.message}`,
        );
      }
      const actions = await director.decide(event, state, caps);
      const finish = (action: ReactorAction): ReactorAction => {
        if (
          failRun ||
          event.type !== "inference.error" ||
          action.type !== "reply"
        ) {
          return attachBackoff(action, timeouts);
        }
        let failure: FailureReplyKey = event.error.category;
        if (signInRejected) failure = "sign_in_rejected";
        if (event.error.message.startsWith(REPETITION_ABORT)) {
          failure = "repeated";
        }
        return caps.reply(failureReplies[failure]);
      };
      if (Array.isArray(actions)) return actions.map(finish);
      return finish(actions);
    },
  };
}
