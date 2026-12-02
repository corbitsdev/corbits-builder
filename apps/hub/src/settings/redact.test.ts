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
    "an environment secret named in parts",
    "AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG 'AWS_SESSION_TOKEN=abc'",
    `AWS_SECRET_ACCESS_KEY=${REDACTED} 'AWS_SESSION_TOKEN=${REDACTED}'`,
  ],
  [
    "plural secret fields",
    {
      apiKeys: ["k1"],
      tokens: { github: "t" },
      secrets: "s",
      passwords: ["p"],
      credentials: { key: "c" },
      authHeaders: { Authorization: "Basic x" },
    },
    {
      apiKeys: REDACTED,
      tokens: REDACTED,
      secrets: REDACTED,
      passwords: REDACTED,
      credentials: REDACTED,
      authHeaders: REDACTED,
    },
  ],
  ["an xAI key", "key xai-abcdefghijklmnopqrstuvwx", `key ${REDACTED}`],
  [
    "quoted env secret assignments",
    "AWS_SECRET_ACCESS_KEY=\"wJalrXUtnFEMI\" MY_PASSWORD='hunter2'",
    `AWS_SECRET_ACCESS_KEY=${REDACTED} MY_PASSWORD=${REDACTED}`,
  ],
  [
    "a Google API key",
    "key AIzaSyA1234567890abcdefghijklmnopqrstuv",
    `key ${REDACTED}`,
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
    {
      inputTokens: 12,
      outputTokens: 3,
      totalTokens: 15,
      credentialId: "cred_1",
      traceKey: "k",
    },
  ],
  ["settings that name tokens", "MAX_TOKENS=4096"],
  ["ordinary text and short private texts", "The Host replied in 4 seconds"],
  ["numbers, booleans and null", [1, true, null]],
])("keeps %s", (_, input) => {
  expect(redact(input)).toEqual(input);
});
