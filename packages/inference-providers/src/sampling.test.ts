import { expect, test } from "bun:test";
import { createProvider } from "./provider.ts";
import { retryDelay } from "./retry.ts";
import {
  binding,
  call,
  outputOf,
  replay,
  request,
  sse,
  stalled,
  streamed,
  textOf,
  userTurn,
} from "./test/replay.ts";

const chunk = (content: string, finish: string | null = null) => ({
  choices: [{ index: 0, delta: { content }, finish_reason: finish }],
});
const answer = (text: string) => sse([chunk(text), chunk("", "stop")], true);
const status =
  (code: number, body: unknown, headers: Record<string, string> = {}) =>
  () =>
    new Response(JSON.stringify(body), { status: code, headers });

const relay = (overrides: Parameters<typeof binding>[1] = {}) =>
  binding("openai-compatible", {
    baseUrl: "http://127.0.0.1:9999/v1",
    ...overrides,
  });

test("a server error is retried on the schedule and the retry's deltas are a new attempt", async () => {
  const { fetch, sent } = replay([
    status(503, { error: { message: "overloaded" } }),
    streamed(answer("Hello.")),
  ]);
  const { result, deltas } = await call(createProvider(relay(), fetch));
  expect(outputOf(result).turn.content).toEqual([
    { type: "text", text: "Hello." },
  ]);
  expect(sent).toHaveLength(2);
  expect(textOf(deltas, 1)).toBe("Hello.");
});

test("the binding's output cap, temperature and effort are sent whatever the request asks, and a routine turn takes its lower effort", async () => {
  const { fetch, sent } = replay([
    streamed(answer("Full.")),
    streamed(answer("Routine.")),
    streamed(answer("Plain.")),
  ]);
  const asked = request({
    options: {
      maxTokens: 32_768,
      temperature: 1,
      thinking: { enabled: true, budgetTokens: 65_536 },
    },
  });
  const tuned = relay({
    limits: { contextTokens: 100_000, maxOutputTokens: 4096 },
    temperature: 0.2,
    effort: "high",
    routineEffort: "medium",
  });
  await call(createProvider(tuned, fetch), asked);
  await call(
    createProvider(tuned, fetch),
    request({ options: { ...asked.options, effort: "low" } }),
  );
  await call(
    createProvider(relay(), fetch),
    request({ options: { effort: "low", temperature: 1 } }),
  );

  const sentOf = (index: number) => {
    const body = sent[index]?.body ?? {};
    return {
      cap: body["max_tokens"] ?? body["max_completion_tokens"],
      temperature: body["temperature"],
      effort: body["reasoning_effort"],
    };
  };
  expect(sentOf(0)).toEqual({ cap: 4096, temperature: 0.2, effort: "high" });
  expect(sentOf(1)).toEqual({ cap: 4096, temperature: 0.2, effort: "medium" });
  expect(sentOf(2)).toEqual({
    cap: 4000,
    temperature: undefined,
    effort: undefined,
  });
});

test("errors past the schedule end as model-unavailable, not retryable", async () => {
  const { fetch, sent } = replay([status(500, { error: { message: "boom" } })]);
  const { result } = await call(
    createProvider(
      relay({
        retry: { backoffMs: [1, 1], budgetMs: 60_000, maxRetryAfterMs: 60_000 },
      }),
      fetch,
    ),
  );
  expect(result).toMatchObject({
    ok: false,
    error: { code: "model-unavailable", retryable: false },
  });
  expect(sent).toHaveLength(3);
});

test("a rate limit waits out Retry-After, and one asking past the cap ends at once as model-quota", async () => {
  const waited = replay([
    status(
      429,
      { error: { type: "rate_limit_error", message: "slow down" } },
      { "retry-after": "0.2" },
    ),
    streamed(answer("ok")),
  ]);
  const started = Date.now();
  outputOf((await call(createProvider(relay(), waited.fetch))).result);
  expect(Date.now() - started).toBeGreaterThanOrEqual(190);

  const refused = replay([
    status(429, { error: { message: "slow down" } }, { "retry-after": "120" }),
  ]);
  const { result } = await call(createProvider(relay(), refused.fetch));
  expect(result).toMatchObject({
    ok: false,
    error: { code: "model-quota", retryable: false },
  });
  expect(refused.sent).toHaveLength(1);
});

test("a refused key is model-unauthorized and is not retried", async () => {
  const { fetch, sent } = replay([
    status(401, { error: { message: "bad key sk-test-secret" } }),
  ]);
  const { result } = await call(createProvider(relay(), fetch));
  expect(result).toMatchObject({
    ok: false,
    error: { code: "model-unauthorized", retryable: false },
  });
  if (!result.ok) expect(result.error.message).not.toContain("sk-test-secret");
  expect(sent).toHaveLength(1);
});

test("an overflowing context keeps Core's code so the agent compacts", async () => {
  const { fetch } = replay([
    status(400, {
      error: {
        code: "context_length_exceeded",
        message: "maximum context length is 8192 tokens",
      },
    }),
  ]);
  const { result } = await call(createProvider(relay(), fetch));
  expect(result).toMatchObject({
    ok: false,
    error: { code: "context-overflow", retryable: false },
  });
});

test("a stream that goes quiet times out, is tried once more, then ends as model-timeout", async () => {
  const { fetch, sent } = replay([
    (signal) => stalled(`data: ${JSON.stringify(chunk("Hel"))}\n\n`, signal),
  ]);
  const provider = createProvider(
    relay({ timeouts: { totalMs: 5000, inactivityMs: 50 } }),
    fetch,
  );
  const { result } = await call(provider);
  expect(result).toMatchObject({
    ok: false,
    error: { code: "model-timeout", retryable: false },
  });
  if (!result.ok) expect(result.error.message).toContain("inactivity");
  expect(sent).toHaveLength(2);
});

test("a call past its total time ends as model-timeout", async () => {
  const { fetch } = replay([(signal) => stalled("", signal)]);
  const provider = createProvider(
    relay({ timeouts: { totalMs: 60, inactivityMs: 5000 } }),
    fetch,
  );
  const { result } = await call(provider);
  expect(result).toMatchObject({ ok: false, error: { code: "model-timeout" } });
  if (!result.ok) expect(result.error.message).toContain("total");
});

test("a cancelled call answers Core's aborted", async () => {
  const controller = new AbortController();
  const { fetch } = replay([
    (signal) => {
      queueMicrotask(() => {
        controller.abort();
      });
      return stalled("", signal);
    },
  ]);
  const { result } = await call(
    createProvider(relay(), fetch),
    undefined,
    undefined,
    controller.signal,
  );
  expect(result).toMatchObject({ ok: false, error: { code: "aborted" } });
});

test("a runaway stream is cut, drawn again, and the clean draw is the answer", async () => {
  const passage = "FINAL: the shell classes are appended. NO!!! ";
  const runaway = sse(
    [...Array.from({ length: 400 }, () => chunk(passage)), chunk("", "stop")],
    true,
  );
  const { fetch, sent } = replay([
    streamed(runaway),
    streamed(answer("Fixed.")),
  ]);
  const { result, deltas } = await call(createProvider(relay(), fetch));
  expect(outputOf(result).turn.content).toEqual([
    { type: "text", text: "Fixed." },
  ]);
  expect(sent).toHaveLength(2);
  expect(textOf(deltas, 0).length).toBeLessThan(passage.length * 400);
  expect(textOf(deltas, 1)).toBe("Fixed.");
});

test("degenerate replies past the resample budget end as degenerate-turn", async () => {
  const repetitive = "word ".repeat(3000);
  const { fetch, sent } = replay([streamed(answer(repetitive))]);
  const { result } = await call(
    createProvider(
      relay({ resample: { attempts: 2, repetitionRatio: 0.2 } }),
      fetch,
    ),
  );
  expect(result).toMatchObject({
    ok: false,
    error: { code: "degenerate-turn", retryable: false },
  });
  expect(sent).toHaveLength(3);
});

test("replies that keep saying nothing end as cut-off-turn", async () => {
  const empty = sse([chunk(""), chunk("", "length")], true);
  const { fetch, sent } = replay([streamed(empty)]);
  const { result } = await call(
    createProvider(
      relay({ resample: { attempts: 1, repetitionRatio: 0.2 } }),
      fetch,
    ),
  );
  expect(result).toMatchObject({
    ok: false,
    error: { code: "cut-off-turn", retryable: false },
  });
  expect(sent).toHaveLength(2);
});

test("the retry schedule stops at the time budget and retries one timeout only", () => {
  const policy = {
    backoffMs: [2000, 8000, 30_000],
    budgetMs: 300_000,
    maxRetryAfterMs: 60_000,
  };
  const transient = {
    kind: "failure",
    error: { message: "x", code: "provider-error", retryable: true },
  } as const;
  expect(
    retryDelay(policy, transient, { attempts: 1, timeouts: 0, elapsedMs: 0 }),
  ).toBe(2000);
  expect(
    retryDelay(policy, transient, { attempts: 3, timeouts: 0, elapsedMs: 0 }),
  ).toBe(30_000);
  expect(
    retryDelay(policy, transient, { attempts: 4, timeouts: 0, elapsedMs: 0 }),
  ).toBeUndefined();
  expect(
    retryDelay(policy, transient, {
      attempts: 1,
      timeouts: 0,
      elapsedMs: 300_001,
    }),
  ).toBeUndefined();
  const limited = {
    kind: "failure",
    error: {
      message: "x",
      code: "rate-limited",
      retryable: true,
      retryAfterMs: 20_000,
    },
  } as const;
  expect(
    retryDelay(policy, limited, { attempts: 1, timeouts: 0, elapsedMs: 0 }),
  ).toBe(20_000);
  const timeout = { kind: "timeout", which: "inactivity" } as const;
  expect(
    retryDelay(policy, timeout, {
      attempts: 1,
      timeouts: 1,
      elapsedMs: 600_000,
    }),
  ).toBe(2000);
  expect(
    retryDelay(policy, timeout, { attempts: 2, timeouts: 2, elapsedMs: 0 }),
  ).toBeUndefined();
});

test("a message taken while a call waited is sent after the call's result", async () => {
  const { fetch, sent } = replay([streamed(answer("Blue it is."))]);
  const at = "2026-12-14T00:00:00.000Z";
  await call(
    createProvider(relay(), fetch),
    request({
      turns: [
        userTurn("Pick a colour"),
        {
          role: "assistant",
          content: [
            { type: "tool_call", id: "q1", name: "question", arguments: {} },
          ],
          at,
        },
        userTurn("Also make it big"),
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              callId: "q1",
              content: [{ type: "text", text: "Blue." }],
            },
          ],
          at,
        },
      ],
    }),
  );
  const messages = (sent[0]?.body["messages"] ?? []) as { role: string }[];
  expect(messages.map(({ role }) => role)).toEqual([
    "user",
    "assistant",
    "tool",
    "user",
  ]);
});
