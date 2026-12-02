import { expect, test } from "bun:test";
import { createRedactor, REDACTED } from "./redact.ts";

const redact = createRedactor([
  { link: "https://dash.example.com/claim?id=keep-me-private", place: "Host" },
  "keep-me",
]);

test.each([
  [
    "a header field",
    { Authorization: "Basic dXNlcjpw" },
    { Authorization: REDACTED },
  ],
  [
    "a cookie in a nested list",
    [{ headers: { "set-cookie": "s=1" } }],
    [{ headers: { "set-cookie": REDACTED } }],
  ],
  [
    "a key field",
    { "x-api-key": "k", accessToken: "t" },
    { "x-api-key": REDACTED, accessToken: REDACTED },
  ],
  ["a bearer token", "sent Bearer abc.def-123", `sent ${REDACTED}`],
  ["a provider key", "key sk-ant-api03-aaaaaaaaaaaaaaaa", `key ${REDACTED}`],
  ["a GitHub token", "ghp_abcdefghijklmnopqrstuvwxyz", REDACTED],
  ["a JWT", "jwt eyJhbGci.eyJzdWIi.c2lnbmF0", `jwt ${REDACTED}`],
  [
    "a query token",
    "https://h.test/cb?code=abc&state=1",
    `https://h.test/cb?code=${REDACTED}&state=1`,
  ],
  [
    "a URL password",
    "postgres://app:hunter2@db:5432/x",
    `postgres://${REDACTED}@db:5432/x`,
  ],
  [
    "an environment secret",
    "OPENAI_API_KEY=abc123 run",
    `OPENAI_API_KEY=${REDACTED} run`,
  ],
  [
    "JSON in a text",
    '{"password":"p","n":1}',
    `{"password":"${REDACTED}","n":1}`,
  ],
  [
    "a private value, longest first",
    "open https://dash.example.com/claim?id=keep-me-private",
    `open ${REDACTED}`,
  ],
  [
    "a private value inside text",
    "said keep-me twice",
    `said ${REDACTED} twice`,
  ],
])("removes %s", (_, input, expected) => {
  expect(redact(input)).toEqual(expected);
});

test.each([
  [
    "token counts and ids",
    { inputTokens: 12, credentialId: "cred_1", traceKey: "k" },
  ],
  ["ordinary text and short private texts", "The Host replied in 4 seconds"],
  ["numbers, booleans and null", [1, true, null]],
])("keeps %s", (_, input) => {
  expect(redact(input)).toEqual(input);
});
