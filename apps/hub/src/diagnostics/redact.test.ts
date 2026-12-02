import { expect, test } from "bun:test";
import { createRedactor, REDACTED } from "./redact.ts";

const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJlLXZhbHVl";
const API_KEY = "sk-ant-api03-Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0L";
const GITHUB_TOKEN = "ghp_0123456789abcdefghijABCDEFGHIJ012345";
const COOKIE = "sid=s%3Aabc123def456.sig789";
const PASSWORD = "hunter2-correct-horse";
const BASIC = btoa(`deploy:${PASSWORD}`);
const OPAQUE = "zq81-opaque-with-no-shape";
const PEM_BODY = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC";
const PRIVATE_TEXT = 'codename "bluebird" launch';
const PRIVATE_NUMBER = 48213;
const PRIVATE_JSON = '{"a":"bluebird"}';

const SECRETS = [
  JWT,
  API_KEY,
  GITHUB_TOKEN,
  COOKIE,
  PASSWORD,
  BASIC,
  OPAQUE,
  PEM_BODY,
  PRIVATE_TEXT,
  String(PRIVATE_NUMBER),
];

// A secret leaks if its text is anywhere in the output, as it is or escaped inside nested JSON.
function expectNoLeak(output: unknown) {
  const text = JSON.stringify(output);
  for (const secret of SECRETS) {
    expect(text).not.toContain(secret);
    expect(text).not.toContain(JSON.stringify(secret).slice(1, -1));
    expect(text).not.toContain(encodeURIComponent(secret));
  }
}

const redact = createRedactor({
  "launch.codename": PRIVATE_TEXT,
  "launch.pin": PRIVATE_NUMBER,
  "launch.json": PRIVATE_JSON,
});

test("a run event and a span leave with no credential, header, key, token or private value", () => {
  const output = redact({
    event: {
      seq: 7,
      body: {
        request: {
          headers: {
            Authorization: `Bearer ${JWT}`,
            cookie: COOKIE,
            "X-Api-Key": API_KEY,
            accept: "application/json",
          },
          // Headers as pairs, the shape fetch and HAR give them.
          pairs: [
            ["Proxy-Authorization", OPAQUE],
            ["Set-Cookie", COOKIE],
            ["accept", "application/json"],
          ],
        },
        clientSecret: OPAQUE,
        credentials: [{ id: "cred_1", value: OPAQUE }],
        tokens: [OPAQUE],
        token: 12345,
        values: { "launch.codename": PRIVATE_TEXT, "launch.pin": 48213 },
        pin: PRIVATE_NUMBER,
        note: `Deploy finished for ${PRIVATE_TEXT} with pin ${String(PRIVATE_NUMBER)}`,
        usage: { inputTokens: 1200, outputTokens: 80 },
      },
    },
    span: {
      attributes: {
        "gen_ai.tool.name": "http",
        "gen_ai.usage.input_tokens": 1200,
        // A tool's arguments are JSON in a string, and its output can hold JSON in JSON.
        "gen_ai.tool.call.arguments": JSON.stringify({
          url: `https://deploy:${PASSWORD}@example.com/hook?access_token=${OPAQUE}`,
          headers: [["authorization", `token ${GITHUB_TOKEN}`]],
          body: JSON.stringify({ password: PASSWORD, note: PRIVATE_TEXT }),
        }),
        "gen_ai.tool.call.result": [
          `OPENAI_API_KEY=${API_KEY}`,
          `Set-Cookie: ${COOKIE}; HttpOnly`,
          `curl -H "Authorization: Bearer ${JWT}" https://example.com`,
          `-----BEGIN RSA PRIVATE KEY-----\n${PEM_BODY}\n-----END RSA PRIVATE KEY-----`,
          `said ${JSON.stringify(PRIVATE_TEXT)} and ${encodeURIComponent(PRIVATE_TEXT)}`,
        ].join("\n"),
      },
    },
  });

  expectNoLeak(output);
  // What a person troubleshooting needs is still there.
  expect(output).toMatchObject({
    event: {
      seq: 7,
      body: {
        request: {
          headers: {
            Authorization: REDACTED,
            cookie: REDACTED,
            accept: "application/json",
          },
          pairs: [
            ["Proxy-Authorization", REDACTED],
            ["Set-Cookie", REDACTED],
            ["accept", "application/json"],
          ],
        },
        tokens: REDACTED,
        token: REDACTED,
        usage: { inputTokens: 1200, outputTokens: 80 },
      },
    },
    span: {
      attributes: {
        "gen_ai.tool.name": "http",
        "gen_ai.usage.input_tokens": 1200,
      },
    },
  });
});

test.each([
  ["a bearer token in a sentence", `sent Bearer ${JWT} to the API`],
  ["a basic credential", `sent Basic ${BASIC} to the registry`],
  ["a provider key on its own", `the key ${API_KEY} was rejected`],
  ["a GitHub token on its own", `cloned with ${GITHUB_TOKEN}`],
  ["a signed web token on its own", `got ${JWT} back`],
  ["an environment line", `DATABASE_PASSWORD=${PASSWORD}`],
  ["a quoted property in broken JSON", `{"api_key": "${OPAQUE}", `],
  ["a query parameter", `GET /hook?client_secret=${OPAQUE}&page=2`],
  ["a URL's user and password", `postgres://app:${PASSWORD}@db.internal/app`],
  ["a cookie header line", `Cookie: ${COOKIE}`],
  ["a key cut off before its end", `-----BEGIN PRIVATE KEY-----\n${PEM_BODY}`],
  ["a private value in a sentence", `the plan is ${PRIVATE_TEXT}, keep quiet`],
])("%s is removed from plain text", (_name, text) => {
  const output = redact(text);
  expectNoLeak(output);
  expect(output).toContain(REDACTED);
});

// The whole value goes, whatever it holds: a tail left beside the marker would still be a secret.
test.each([
  // An escaped quote belongs to the credential, in whole JSON, in JSON inside a log line and in
  // JSON cut short.
  ...['prefix"secret-suffix', 'prefix\\"secret-suffix'].flatMap(
    (credential): [string, string][] => {
      const held = JSON.stringify({ password: credential, status: "ok" });
      return [
        [held, JSON.stringify({ password: REDACTED, status: "ok" })],
        [`log ${held}`, `log {"password":${REDACTED},"status":"ok"}`],
        [
          `{"password":${JSON.stringify(credential)},`,
          `{"password":${REDACTED},`,
        ],
      ];
    },
  ),
  // Text glued after a closing quote goes with it, up to the delimiter that ends the value.
  ...['"', "'"].flatMap((quote) =>
    [
      "",
      ",status=ok",
      "{",
      "}",
      "[",
      "]",
      ";status=ok",
      " ok",
      "\tok",
      "\nok",
    ].map((suffix): [string, string] => [
      `password=${quote}abc${quote}def${suffix}`,
      `password=${REDACTED}${suffix}`,
    ]),
  ),
  // An unquoted value runs to the next space, through any delimiter inside it.
  ...[",", ";", "&", '"', "'", "}", "]", "=", "/", "\\"].flatMap(
    (delimiter): [string, string][] => {
      const credential = `prefix${delimiter}secret-tail${delimiter}last-part`;
      return [
        [`password=${credential} status=ok`, `password=${REDACTED} status=ok`],
        [`input_tokens=${credential}`, `input_tokens=${REDACTED}`],
      ];
    },
  ),
  [
    `clone https://${OPAQUE}@example.com/repo cache redis://:${PASSWORD}@cache.internal/0`,
    `clone https://${REDACTED}@example.com/repo cache redis://${REDACTED}@cache.internal/0`,
  ],
  ...["Cookie", "Authorization", "Set-Cookie", "X-Api-Key"].map(
    (name): [string, string] => [
      JSON.stringify({ name, value: OPAQUE }),
      JSON.stringify({ name, value: REDACTED }),
    ],
  ),
  [`password="prefix secret-tail`, `password=${REDACTED}`],
  // A private value that is itself JSON goes before any string around it is decoded.
  [PRIVATE_JSON, REDACTED],
  [JSON.stringify({ note: PRIVATE_JSON }), JSON.stringify({ note: REDACTED })],
  [`logged ${JSON.stringify(PRIVATE_JSON)}`, `logged "${REDACTED}"`],
])("%j leaves as %j", (text, expected) => {
  expect(redact(text)).toBe(expected);
});

test.each([
  [1, JSON.stringify({ password: REDACTED, status: "ok" })],
  [2, JSON.stringify({ password: REDACTED, status: "ok" })],
  [3, JSON.stringify({ password: REDACTED, status: "ok" })],
  // Past the decoding limit the content is withheld, since it cannot be inspected.
  [4, REDACTED],
])("JSON encoded %i times leaves no credential", (depth, innermost) => {
  let input = JSON.stringify({ password: OPAQUE, status: "ok" });
  let expected = innermost;
  for (let layer = 1; layer < depth; layer++) {
    input = JSON.stringify(input);
    expected = JSON.stringify(expected);
  }
  expect(redact({ result: input })).toEqual({ result: expected });
});

test.each(["max_tokens", "inputTokenCount", "gen_ai.usage.input_tokens"])(
  "a numeric %s is kept, and anything else under that name is removed",
  (name) => {
    const payload = { [name]: 4096 };
    expect(redact(payload)).toEqual(payload);
    expect(redact(JSON.stringify(payload))).toBe(JSON.stringify(payload));
    // A count in a text log can end with the punctuation or JSON delimiter that follows it.
    for (const tail of ["", ",", ";", "}", "]"])
      expect(redact(`usage ${name}=4096${tail}`)).toBe(
        `usage ${name}=4096${tail}`,
      );
    expect(redact({ [name]: OPAQUE })).toEqual({ [name]: REDACTED });
    expect(redact(`usage ${name}=${OPAQUE}`)).toBe(`usage ${name}=${REDACTED}`);
    expect(redact(`usage ${name}="4096"`)).toBe(`usage ${name}=${REDACTED}`);
  },
);
