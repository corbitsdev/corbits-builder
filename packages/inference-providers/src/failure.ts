// The one place a provider's failure becomes a ModelFailureCode. Retries are this package's, so
// every mapped failure is final (`retryable: false`) and Core's agent retries only a worker that
// died mid-call.
import { failure, type Failure } from "@corbits-experimental/core-protocol";
import type { ModelFailureCode } from "./types.ts";

const MODEL_FAILURE_CODES: ReadonlySet<string> = new Set<ModelFailureCode>([
  "model-timeout",
  "model-unavailable",
  "model-unauthorized",
  "model-quota",
  "degenerate-turn",
  "cut-off-turn",
  "protocol-mismatch",
  "context-overflow",
]);

// Core's own wording test misses Gemini's: "The input token count (N) exceeds the maximum number
// of tokens allowed (M)".
const OVERFLOW =
  /exceeds the maximum number of tokens|context_length_exceeded/iu;

/** A failure a kind already classified, which the mapping passes through. */
export function modelFailure(code: ModelFailureCode, message: string): Failure {
  return failure({ message, code, retryable: false });
}

function mappedCode(error: Failure): ModelFailureCode {
  const code = error.code ?? "";
  if (MODEL_FAILURE_CODES.has(code)) return code as ModelFailureCode;
  switch (code) {
    case "rate-limited":
      return "model-quota";
    case "unauthorized":
      return "model-unauthorized";
    case "provider-error":
      // The kit marks a broken wire protocol not retryable and a refused or dropped
      // connection retryable.
      return error.retryable === true
        ? "model-unavailable"
        : "protocol-mismatch";
    case "invalid-request":
      return OVERFLOW.test(error.message)
        ? "context-overflow"
        : "protocol-mismatch";
    default:
      return "protocol-mismatch";
  }
}

/**
 * The final failure of a call. A cancelled call stays Core's `aborted`: nothing failed, the run
 * stopped waiting.
 */
export function finalFailure(error: Failure): Failure {
  if (error.code === "aborted") return error;
  return modelFailure(mappedCode(error), error.message);
}
