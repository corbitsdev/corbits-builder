import { expect, test } from "bun:test";
import { wording } from "../config.ts";
import { humanFault, replyFault } from "./human-fault.ts";

test.each<[string, string]>([
  ["openai 401: Incorrect API key provided.", "unauthorized"],
  ["openai 429: Too many requests", "rate-limited"],
  ['{"error":{"type":"invalid_request_error"}}', "invalid-request"],
  ["HTTP 502 Bad Gateway", "provider-error"],
  ["", "interrupted"],
])("maps raw Core failure %s (%s) to plain wording", (raw, code) => {
  const mapped = wording.fault.core[code];
  expect(mapped).toBeTruthy();
  expect(replyFault(raw, code)).toBe(mapped ?? "");
});

test.each<[string, string]>([
  [
    "Connect an AI provider to get started — or choose your AI model in Settings → Models.",
    "not-found",
  ],
  [
    "gpt-6.2-sol cannot use tools through OpenAI Chat Completions. In Settings, select OpenAI Responses for this provider, then try again.",
    "invalid-request",
  ],
  ["The ChatGPT sign-in is gone; sign in again in Settings.", "unauthorized"],
])(
  "preserves plain human server sentence %s despite code %s",
  (plain, code) => {
    expect(replyFault(plain, code)).toBe(plain);
  },
);

test("preserves readable fallback messages", () => {
  expect(replyFault("Something readable.", undefined, "Fallback.")).toBe(
    "Something readable.",
  );
  expect(humanFault(new Error("Try again."), "Fallback.")).toBe("Try again.");
});

test.each([
  "run_abc123 crashed",
  "agent-1a2b3c4d stopped unexpectedly",
  `sha256 ${"a".repeat(64)}`,
  "HTTP 502 Bad Gateway",
  "openai 401: Incorrect API key provided.",
  "Bad Gateway",
  "   ",
])("redacts internal or raw status message %s to fallback", (raw) => {
  expect(replyFault(raw, undefined, "Fallback.")).toBe("Fallback.");
  expect(humanFault(new Error(raw), "Fallback.")).toBe("Fallback.");
});
