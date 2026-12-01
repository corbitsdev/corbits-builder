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
});

test("a run event and a span leave with no credential, header, key, token or private value", () => {
  const output = redact({
    event: {
      seq: 7,
      type: "StepCompleted",
      body: {
        request: {
          headers: {
            Authorization: `Bearer ${JWT}`,
            cookie: COOKIE,
            "X-Api-Key": API_KEY,
            accept: "application/json",
          },
        },
        clientSecret: OPAQUE,
        credentials: [{ id: "cred_1", value: OPAQUE }],
        values: { "launch.codename": PRIVATE_TEXT, "launch.pin": 48213 },
        pin: PRIVATE_NUMBER,
        note: `Deploy finished for ${PRIVATE_TEXT} with pin ${String(PRIVATE_NUMBER)}`,
        usage: { inputTokens: 1200, outputTokens: 80 },
      },
    },
    span: {
      name: "execute_tool http",
      attributes: {
        "gen_ai.tool.name": "http",
        "gen_ai.usage.input_tokens": 1200,
        // A tool's arguments are JSON in a string, and its output can hold JSON in JSON.
        "gen_ai.tool.call.arguments": JSON.stringify({
          url: `https://deploy:${PASSWORD}@example.com/hook?access_token=${OPAQUE}`,
          headers: { authorization: `token ${GITHUB_TOKEN}` },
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
      type: "StepCompleted",
      body: {
        request: {
          headers: {
            Authorization: REDACTED,
            cookie: REDACTED,
            accept: "application/json",
          },
        },
        usage: { inputTokens: 1200, outputTokens: 80 },
      },
    },
    span: {
      name: "execute_tool http",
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

test("a count of tokens is kept, and a token under the same kind of name is not", () => {
  expect(redact({ maxTokens: 4096, tokens: [OPAQUE], token: 12345 })).toEqual({
    maxTokens: 4096,
    tokens: REDACTED,
    token: REDACTED,
  });
});

test("private JSON literals are removed before decoding strings in other fields", () => {
  const privateJson = '{"a":"bluebird"}';
  const redactPrivate = createRedactor({ private: privateJson });
  expect(redactPrivate(privateJson)).toBe(REDACTED);
  expect(redactPrivate({ note: privateJson })).toEqual({ note: REDACTED });
  expect(redactPrivate(JSON.stringify({ note: privateJson }))).toBe(
    JSON.stringify({ note: REDACTED }),
  );
  expect(redactPrivate(`logged ${JSON.stringify(privateJson)}`)).toBe(
    `logged "${REDACTED}"`,
  );
});

test.each(['prefix"secret-suffix', 'prefix\\"secret-suffix'])(
  "escaped credential %s is removed completely from JSON and text logs",
  (credential) => {
    const payload = { password: credential, status: "ok" };
    expect(redact(JSON.stringify(payload))).toBe(
      JSON.stringify({ password: REDACTED, status: "ok" }),
    );
    expect(redact(`log ${JSON.stringify(payload)}`)).toBe(
      `log {"password":${REDACTED},"status":"ok"}`,
    );
    expect(redact(`{"password":${JSON.stringify(credential)},`)).toBe(
      `{"password":${REDACTED},`,
    );
  },
);

test.each(['"', "'"])(
  "a credential with a raw %s consumes its glued tail and preserves delimiters",
  (quote) => {
    for (const suffix of [
      "",
      ",status=ok",
      "{",
      "}",
      "[",
      "]",
      ";status=ok",
      " status=ok",
      "\tstatus=ok",
      "\nstatus=ok",
    ]) {
      expect(redact(`password=${quote}abc${quote}def${suffix}`)).toBe(
        `password=${REDACTED}${suffix}`,
      );
    }
  },
);

test.each([1, 2, 3])(
  "JSON encoded %i times is recursively redacted",
  (depth) => {
    let input = JSON.stringify({
      password: 'prefix"secret-suffix',
      status: "ok",
    });
    let expected = JSON.stringify({ password: REDACTED, status: "ok" });
    for (let layer = 1; layer < depth; layer++) {
      input = JSON.stringify(input);
      expected = JSON.stringify(expected);
    }
    expect(redact({ result: input })).toEqual({ result: expected });
  },
);

test("JSON delimiters inside an unquoted credential do not expose its suffix", () => {
  expect(redact("password=prefix}secret-suffix")).toBe(`password=${REDACTED}`);
  expect(redact("token=prefix]secret-suffix")).toBe(`token=${REDACTED}`);
});

test.each([",", ";", "&", '"', "'", "}", "]", "=", "/", "\\"])(
  "an unquoted credential containing %s is removed through its entire tail",
  (delimiter) => {
    const credential = `prefix${delimiter}secret-tail${delimiter}last-part`;
    expect(redact(`password=${credential} status=ok`)).toBe(
      `password=${REDACTED} status=ok`,
    );
    expect(redact(`input_tokens=${credential}`)).toBe(
      `input_tokens=${REDACTED}`,
    );
    expect(
      redact(`input_tokens=4096, output_tokens=80; tokenCount=4176}`),
    ).toBe("input_tokens=4096, output_tokens=80; tokenCount=4176}");
  },
);

test("JSON beyond the decoding limit is withheld", () => {
  let input = JSON.stringify({ password: OPAQUE });
  let expected = REDACTED;
  for (let layer = 0; layer < 3; layer++) {
    input = JSON.stringify(input);
    expected = JSON.stringify(expected);
  }
  expect(redact(input)).toBe(expected);
});

test("credential header tuples are redacted in arrays and embedded JSON", () => {
  const headers = [
    ["Authorization", "opaque-test-credential"],
    ["Cookie", "session=opaque-test-cookie"],
    ["Proxy-Authorization", OPAQUE],
    ["Set-Cookie", COOKIE],
    ["X-Api-Key", OPAQUE],
    ["accept", "application/json"],
  ];
  const expected = [
    ["Authorization", REDACTED],
    ["Cookie", REDACTED],
    ["Proxy-Authorization", REDACTED],
    ["Set-Cookie", REDACTED],
    ["X-Api-Key", REDACTED],
    ["accept", "application/json"],
  ];
  expect(redact({ headers })).toEqual({ headers: expected });
  expect(redact(JSON.stringify({ headers }))).toBe(
    JSON.stringify({ headers: expected }),
  );
});

test.each([
  "max_tokens",
  "max_completion_tokens",
  "input_tokens",
  "output_tokens",
  "tokenCount",
  "inputTokenCount",
  "gen_ai.usage.input_tokens",
])("numeric %s survives in objects, JSON and text logs", (name) => {
  const payload = { [name]: 4096 };
  expect(redact(payload)).toEqual(payload);
  expect(redact(JSON.stringify(payload))).toBe(JSON.stringify(payload));
  expect(redact(`usage ${JSON.stringify(payload)}`)).toBe(
    `usage ${JSON.stringify(payload)}`,
  );
  expect(redact(`usage ${name}=4096`)).toBe(`usage ${name}=4096`);
  expect(redact({ [name]: OPAQUE })).toEqual({ [name]: REDACTED });
  expect(redact(`usage ${name}=${OPAQUE}`)).toBe(`usage ${name}=${REDACTED}`);
  expect(redact(`usage ${name}="4096"`)).toBe(`usage ${name}=${REDACTED}`);
});
