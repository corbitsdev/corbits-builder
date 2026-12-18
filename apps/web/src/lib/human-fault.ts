import { ProductApiError, refusalBody } from "../api/transport.ts";
import { parseRefusal } from "../api/types.ts";
import { wording } from "../config.ts";

const STATUS_LINE =
  /^(?:bad request|unauthorized|forbidden|not found|method not allowed|not acceptable|conflict|gone|unprocessable content|too many requests|internal server error|not implemented|bad gateway|service unavailable|gateway timeout)$/i;

const INTERNAL =
  /\b(?:run_[A-Za-z0-9_-]+|agent-[0-9a-f]{8}|[0-9a-f]{64}|HTTP\s*\d{3})\b/i;

const RAW_SERVER_DETAIL =
  /^[a-z0-9._-]+\s+(?:\d{3}|stream(?:\s+(?:error|failed))?|network\s+error)\b(?:\s*:|\s*$)|^(?:director|agent)\s+\S+\s+(?:threw|reached\s+maxTurns)\b|^(?:no credential|unknown sidecar|unknown tool)\b|\b[a-z0-9_-]+\s+may not use\b|\bstatus(?:\s+code)?\s*[:=]?\s*\d{3}\b|[{}[\]]|https?:\/\/|\/v\d+\/|\b(?:invalid_api_key|rate_limit_exceeded|context_length_exceeded|insufficient_quota|authentication_error|permission_error)\b|\n\s+at\s+/i;

const SENTENCE_END = /[.!?]$/u;

function isPlainHumanMessage(raw: string): boolean {
  const text = raw.trim();
  return (
    text.length > 0 &&
    SENTENCE_END.test(text) &&
    !STATUS_LINE.test(text) &&
    !INTERNAL.test(text) &&
    !RAW_SERVER_DETAIL.test(text)
  );
}

function cleanFaultMessage(raw: string, fallback: string): string {
  const text = raw.trim();
  if (
    text.length === 0 ||
    STATUS_LINE.test(text) ||
    INTERNAL.test(text) ||
    RAW_SERVER_DETAIL.test(text)
  ) {
    return fallback;
  }
  return text;
}

function faultForStatus(status: number, fallback: string): string {
  const text = wording.fault.status;
  if (status === 401 || status === 403) return text.signIn;
  if (status === 404) return text.notFound;
  if (status === 408 || status === 429) return text.slow;
  if (status === 409) return text.busy;
  if (status === 502 || status === 503 || status === 504)
    return text.unreachable;
  if (status >= 500) return text.serverError;
  return fallback;
}

/** A sentence safe to put in the transcript, composer, or an empty state. */
export function humanFault(cause: unknown, fallback: string): string {
  if (cause instanceof ProductApiError)
    return faultForStatus(cause.response.status, fallback);
  const message = cause instanceof Error ? cause.message : "";
  return cleanFaultMessage(message, fallback);
}

/** Why a reply failed, keeping clean human sentences or mapping raw Core failures by `Failure.code`. */
export function replyFault(
  reason: string,
  code?: string,
  fallback: string = wording.message.coordinatorStopped,
): string {
  const trimmed = reason.trim();
  if (isPlainHumanMessage(trimmed)) return trimmed;
  const mapped = code === undefined ? undefined : wording.fault.core[code];
  if (mapped !== undefined) return mapped;
  return cleanFaultMessage(reason, fallback);
}

/** The `code` in a failed response's body, when there is one. */
export async function responseCode(
  cause: unknown,
): Promise<string | undefined> {
  if (!(cause instanceof ProductApiError)) return undefined;
  return parseRefusal(await refusalBody(cause)).code;
}

/** Like `humanFault`, but names a known conflict by the `code` in the response body. */
export async function humanFaultWithCode(
  cause: unknown,
  fallback: string,
): Promise<string> {
  const code =
    cause instanceof ProductApiError && cause.response.status === 409
      ? await responseCode(cause)
      : undefined;
  const sentence = code === undefined ? undefined : wording.fault.refused[code];
  return sentence ?? humanFault(cause, fallback);
}
