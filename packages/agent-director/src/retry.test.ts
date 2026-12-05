import { expect, test } from "bun:test";
import { createCapabilities } from "@intx/inference";
import type {
  InferenceError,
  ReactorAction,
  ReactorDirector,
  ReactorInboundEvent,
  ReactorState,
  RetryPolicy,
} from "@intx/types/runtime";
import { DEFAULT_FAILURE_REPLIES, withRetryPolicy } from "./retry.ts";

const STATE: ReactorState = {
  turns: [],
  activeForks: [],
  pendingOperations: [],
  activeGates: [],
  tokenUsage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, thinking: 0 },
  lastCycleUsage: null,
  lastCycleSource: null,
  sessionId: "session",
};

const baseDirector: ReactorDirector = {
  decide: async (event, _state, caps) => {
    if (event.type === "inference.error") {
      return caps.reply(event.error.message);
    }
    return caps.infer();
  },
};

function failed(error: InferenceError): ReactorInboundEvent {
  return { type: "inference.error", error, partial: { text: "" } };
}

function toActions(result: ReactorAction | ReactorAction[]): ReactorAction[] {
  if (Array.isArray(result)) return result;
  return [result];
}

async function getRetryPolicy(): Promise<RetryPolicy> {
  const director = withRetryPolicy(baseDirector, false, {});
  const result = await director.decide(
    { type: "reactor.gate.cleared", gateId: "gate", reason: "resolved" },
    STATE,
    createCapabilities(),
  );
  const infer = toActions(result).find((action) => action.type === "infer");
  if (infer?.type !== "infer" || infer.options?.retryPolicy === undefined) {
    throw new Error("missing_retry_policy");
  }
  return infer.options.retryPolicy;
}

async function coordinatorReply(error: InferenceError): Promise<string> {
  const director = withRetryPolicy(baseDirector, false, {});
  const result = await director.decide(
    failed(error),
    STATE,
    createCapabilities(),
  );
  const reply = toActions(result).find((action) => action.type === "reply");
  if (reply?.type !== "reply") throw new Error("missing_reply");
  return reply.content;
}

test("message-less transient SSE error retries on backoff", async () => {
  const policy = await getRetryPolicy();
  const error: InferenceError = {
    category: "protocol_mismatch",
    message: "codex: stream error",
  };
  expect(await policy({ error, attempt: 1, elapsedMs: 0 })).toEqual({
    kind: "retry",
    delayMs: 2_000,
  });
  expect(await policy({ error, attempt: 4, elapsedMs: 0 })).toEqual({
    kind: "abort",
  });
});

test("SSE error with non-retryable raw payload does not retry", async () => {
  const policy = await getRetryPolicy();
  const invalidRequest: InferenceError = {
    category: "protocol_mismatch",
    message: "codex: stream error",
    raw: {
      type: "error",
      error: {
        type: "invalid_request_error",
        code: null,
        message: "Invalid model parameter",
      },
    },
  };
  const clientStatus: InferenceError = {
    category: "protocol_mismatch",
    message: "codex: stream error",
    raw: { type: "error", status: 400 },
  };
  expect(
    await policy({ error: invalidRequest, attempt: 1, elapsedMs: 0 }),
  ).toEqual({ kind: "abort" });
  expect(
    await policy({ error: clientStatus, attempt: 1, elapsedMs: 0 }),
  ).toEqual({ kind: "abort" });
});

test("response.failed and transient raw server errors retry", async () => {
  const policy = await getRetryPolicy();
  const responseFailedWithServerError: InferenceError = {
    category: "protocol_mismatch",
    message: "codex: The server had an error while processing your request.",
    raw: {
      type: "response.failed",
      response: {
        status: "failed",
        error: {
          code: "server_error",
          message: "The server had an error while processing your request.",
        },
      },
    },
  };
  const messageLessResponseFailed: InferenceError = {
    category: "protocol_mismatch",
    message: "codex: response failed",
    raw: { type: "response.failed", response: { status: "failed" } },
  };
  const serverStatus: InferenceError = {
    category: "protocol_mismatch",
    message: "codex: Upstream unavailable",
    raw: { status: 503 },
  };
  expect(
    await policy({
      error: responseFailedWithServerError,
      attempt: 1,
      elapsedMs: 0,
    }),
  ).toEqual({ kind: "retry", delayMs: 2_000 });
  expect(
    await policy({
      error: messageLessResponseFailed,
      attempt: 1,
      elapsedMs: 0,
    }),
  ).toEqual({ kind: "retry", delayMs: 2_000 });
  expect(
    await policy({ error: serverStatus, attempt: 1, elapsedMs: 0 }),
  ).toEqual({ kind: "retry", delayMs: 2_000 });
});

test("coordinator maps exhausted transient stream errors to the retryable reply", async () => {
  const transientStream: InferenceError = {
    category: "protocol_mismatch",
    message: "codex: stream error",
  };
  const serverFailed: InferenceError = {
    category: "protocol_mismatch",
    message: "codex: The server had an error while processing your request.",
    raw: {
      type: "response.failed",
      response: {
        status: "failed",
        error: { code: "server_error" },
      },
    },
  };
  const permanentStream: InferenceError = {
    category: "protocol_mismatch",
    message: "codex: stream error",
    raw: {
      type: "error",
      error: { type: "invalid_request_error" },
    },
  };
  expect(await coordinatorReply(transientStream)).toBe(
    DEFAULT_FAILURE_REPLIES.retryable,
  );
  expect(await coordinatorReply(serverFailed)).toBe(
    DEFAULT_FAILURE_REPLIES.retryable,
  );
  expect(await coordinatorReply(permanentStream)).toBe(
    DEFAULT_FAILURE_REPLIES.protocol_mismatch,
  );
});
