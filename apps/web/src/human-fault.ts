/**
 * What a person may read when a request fails.
 *
 * Status lines, hashes, and run ids stay in logs. The room gets one short
 * sentence, or the caller's own plain words when those words are already human.
 */
import { type } from "arktype";
import { ProductApiError } from "@corbits-builder/client";
import { refusalBody } from "./api/transport.ts";
import { wording } from "./config.ts";

const STATUS_LINE =
  /^(?:bad request|unauthorized|forbidden|not found|method not allowed|not acceptable|conflict|gone|unprocessable content|too many requests|internal server error|not implemented|bad gateway|service unavailable|gateway timeout)$/i;

const INTERNAL = /\b(?:run_[A-Za-z0-9_-]+|[0-9a-f]{64}|HTTP\s*\d{3})\b/i;

const RefusalCode = type({ code: "string" });

function faultForStatus(status: number, fallback: string): string {
  const text = wording.fault.status;
  if (status === 401 || status === 403) return text.signIn;
  if (status === 404) return text.notFound;
  if (status === 408 || status === 429) return text.slow;
  if (status === 409) return text.busy;
  if (status >= 500) return text.unreachable;
  return fallback;
}

/** A sentence safe to put in the transcript, composer, or an empty state. */
export function humanFault(cause: unknown, fallback: string): string {
  if (cause instanceof ProductApiError)
    return faultForStatus(cause.response.status, fallback);
  const message = cause instanceof Error ? cause.message.trim() : "";
  if (
    message.length === 0 ||
    STATUS_LINE.test(message) ||
    INTERNAL.test(message)
  )
    return fallback;
  return message;
}

/** The `code` in a failed response's body, when there is one. */
export async function responseCode(
  cause: unknown,
): Promise<string | undefined> {
  if (!(cause instanceof ProductApiError)) return undefined;
  const parsed = RefusalCode(await refusalBody(cause));
  if (parsed instanceof type.errors) return undefined;
  return parsed.code;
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
