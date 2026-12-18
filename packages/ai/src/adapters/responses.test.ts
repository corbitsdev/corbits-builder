import { describe, expect, test } from "bun:test";
import type { Fetch, OnDelta } from "@corbits-experimental/core-adapter-kit";
import {
  bytesReader,
  createBlobsMemory,
  textOf,
  type Turn,
} from "@corbits-experimental/core-protocol";
import { type } from "arktype";
import {
  createBuilderAgent,
  createModelInference,
  type Model,
} from "../index.ts";

type Event = Record<string, unknown>;
type Sent = { headers: Headers; body: Record<string, unknown> };

const JsonObject = type("string.json.parse").to("Record<string, unknown>");
const MODEL_ID = "gpt-6.2-sol";
const CHATGPT: Model = {
  provider: "chatgpt",
  baseURL: "https://chatgpt.com/backend-api",
  model: MODEL_ID,
  key: "test-key",
};
const OPENAI: Model = {
  provider: "openai-responses",
  baseURL: "https://api.openai.com/v1",
  model: MODEL_ID,
  key: "test-key",
};
const XAI: Model = {
  provider: "xai",
  baseURL: "https://api.x.ai/v1",
  model: "grok-4",
  key: "test-key",
};
const COMPLETED: Event = {
  type: "response.completed",
  response: { model: MODEL_ID },
};
const REASONING = {
  type: "reasoning",
  id: "rs_1",
  encrypted_content: "opaque",
  summary: [{ type: "summary_text", text: "plan" }],
};

function userTurn(text: string): Turn {
  return {
    role: "user",
    content: [{ type: "text", text }],
    at: "2026-01-01T00:00:00.000Z",
  };
}

function reasoned(encrypted_content: string): Event {
  return {
    type: "response.output_item.done",
    item: { ...REASONING, encrypted_content },
  };
}

function said(delta: string): Event {
  return { type: "response.output_text.delta", delta };
}

function incomplete(reason: string, output: readonly Event[] = []): Event {
  return {
    type: "response.incomplete",
    response: { model: MODEL_ID, incomplete_details: { reason }, output },
  };
}

function shellCall(id: string, argumentsJson: string): Event[] {
  return [
    {
      type: "response.output_item.added",
      item: { type: "function_call", id, call_id: id, name: "shell" },
    },
    {
      type: "response.function_call_arguments.delta",
      item_id: id,
      delta: argumentsJson,
    },
  ];
}

function sse(events: readonly Event[]): Response {
  return new Response(
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
    { headers: { "content-type": "text/event-stream" } },
  );
}

async function ask(
  model: Model,
  events: readonly Event[],
  turns: Turn[] = [userTurn("Hello")],
  runId = "run",
  onDelta?: OnDelta,
) {
  const sent: Sent[] = [];
  const fetch: Fetch = async (_url, init) => {
    sent.push({
      headers: new Headers(init?.headers),
      body: JsonObject.assert(init?.body),
    });
    return sse(events);
  };
  const result = await createModelInference(model, { fetch, onDelta }).complete(
    {
      source: { sourceId: "default", model: model.model },
      turns,
      tools: [],
      options: { effort: "medium" },
    },
    {
      runId,
      intentId: "intent",
      directorRef: "builder/test",
      bytes: bytesReader(createBlobsMemory(), "run"),
    },
    new AbortController().signal,
  );
  const [request] = sent;
  if (request === undefined) throw new Error("the adapter sent no request");
  return { result, request };
}

async function reply(model: Model, events: readonly Event[]) {
  const { result } = await ask(model, events);
  if (!result.ok) throw new Error(result.error.message);
  return result.output;
}

async function replayed(from: Model, to: Model, reportedModel = MODEL_ID) {
  const { turn } = await reply(from, [
    reasoned("opaque"),
    said("Done"),
    { type: "response.completed", response: { model: reportedModel } },
  ]);
  const { request } = await ask(
    to,
    [COMPLETED],
    [userTurn("Hello"), turn, userTurn("Next")],
  );
  return request.body["input"];
}

describe("mid-stream failures", () => {
  const failed = (error: Event): Event => ({
    type: "response.failed",
    response: { error },
  });

  for (const [label, event, code, retryable] of [
    [
      "overflow in response.failed",
      failed({ code: "context_length_exceeded", message: "Too long" }),
      "context-overflow",
      false,
    ],
    [
      "overflow in a flat error event",
      { type: "error", code: "context_length_exceeded", message: "Too long" },
      "context-overflow",
      false,
    ],
    [
      "a policy refusal in a nested error event",
      { type: "error", error: { code: "cyber_policy", message: "Flagged" } },
      "invalid-request",
      false,
    ],
    [
      "a spent quota named only by its type",
      failed({ type: "insufficient_quota", code: null, message: "Spent" }),
      "invalid-request",
      false,
    ],
    [
      "a rate limit",
      failed({ code: "rate_limit_exceeded", message: "Slow down" }),
      "rate-limited",
      true,
    ],
  ] as const) {
    test(`${label} is ${code}`, async () => {
      const { result } = await ask(CHATGPT, [event]);
      expect(result).toMatchObject({ ok: false, error: { code, retryable } });
    });
  }

  for (const [retryable, codes] of [
    [
      false,
      [
        "content_policy_violation",
        "credit_balance_exhausted",
        "data_residency_mismatch",
        "empty_image_file",
        "image_too_large",
        "insufficient_quota",
        "invalid_prompt",
        "model_not_found",
        "project_spend_limit_exceeded",
        "unsupported_image_media_type",
        "usage_not_included",
      ],
    ],
    [
      true,
      [
        "failed_to_download_image",
        "policy_capacity_unavailable",
        "server_error",
        "slow_down",
        "a_code_we_do_not_know",
      ],
    ],
  ] as const) {
    for (const code of codes) {
      test(`${code} is ${retryable ? "" : "not "}retried`, async () => {
        const { result } = await ask(CHATGPT, [failed({ code })]);
        expect(result).toMatchObject({ ok: false, error: { retryable } });
      });
    }
  }

  for (const [message, retryAfterMs] of [
    ["Please try again in 11.054s. Visit us.", 11_054],
    ["Please try again in 28ms.", 28],
    // Core allows a day at most.
    ["Please try again in 604800s.", 86_400_000],
  ] as const) {
    test(`a rate limit that says "${message}" waits ${String(retryAfterMs)} ms`, async () => {
      const { result } = await ask(CHATGPT, [
        failed({ code: "rate_limit_exceeded", message }),
      ]);
      expect(result).toMatchObject({ ok: false, error: { retryAfterMs } });
    });
  }
});

describe("stateless reasoning", () => {
  for (const [label, model] of [
    ["ChatGPT", CHATGPT],
    ["OpenAI", OPENAI],
  ] as const) {
    test(`${label} stores nothing and returns its reasoning encrypted, with no summary asked for`, async () => {
      const { request } = await ask(model, [COMPLETED]);
      expect(request.body).toMatchObject({
        store: false,
        include: ["reasoning.encrypted_content"],
        reasoning: { effort: "medium" },
      });
      expect(request.body["reasoning"]).not.toHaveProperty("summary");
    });
  }

  test("xAI requests are left as they were", async () => {
    const { request } = await ask(XAI, [COMPLETED]);
    expect(request.body).not.toHaveProperty("store");
    expect(request.body).not.toHaveProperty("include");
  });

  test("streamed thinking is kept with the item that seals it, and an item with none is redacted", async () => {
    const { turn } = await reply(CHATGPT, [
      { type: "response.reasoning_summary_text.delta", delta: "plan" },
      reasoned("opaque-1"),
      reasoned("opaque-2"),
      COMPLETED,
    ]);
    expect(turn.content).toMatchObject([
      {
        type: "thinking",
        thinking: "plan",
        signature: expect.stringContaining("opaque-1"),
      },
      { type: "redacted_thinking", data: expect.stringContaining("opaque-2") },
    ]);
  });

  test("the next turn replays reasoning before the reply it led to, also when a dated snapshot answered", async () => {
    const expected = [
      { role: "user", content: [{ type: "input_text", text: "Hello" }] },
      {
        type: "reasoning",
        summary: REASONING.summary,
        encrypted_content: "opaque",
      },
      { role: "assistant", content: [{ type: "output_text", text: "Done" }] },
      { role: "user", content: [{ type: "input_text", text: "Next" }] },
    ];
    expect(await replayed(CHATGPT, CHATGPT)).toEqual(expected);
    expect(await replayed(OPENAI, OPENAI, `${MODEL_ID}-2026-01-31`)).toEqual(
      expected,
    );
  });

  test("reasoning, text and calls are replayed in the order they were streamed", async () => {
    const { turn } = await reply(CHATGPT, [
      reasoned("opaque-1"),
      said("Looking"),
      reasoned("opaque-2"),
      ...shellCall("call_1", '{"command":"ls"}'),
      reasoned("opaque-3"),
      ...shellCall("call_2", '{"command":"pwd"}'),
      said("Found"),
      COMPLETED,
    ]);
    const { request } = await ask(CHATGPT, [COMPLETED], [turn]);
    expect(request.body["input"]).toMatchObject([
      { type: "reasoning", encrypted_content: "opaque-1" },
      { role: "assistant", content: [{ text: "Looking" }] },
      { type: "reasoning", encrypted_content: "opaque-2" },
      { type: "function_call", call_id: "call_1" },
      { type: "reasoning", encrypted_content: "opaque-3" },
      { type: "function_call", call_id: "call_2" },
      { role: "assistant", content: [{ text: "Found" }] },
    ]);
  });

  test("reasoning is replayed only to the account, model and provider that issued it", async () => {
    const accountA = { ...CHATGPT, quirks: { accountId: "acct_a" } };
    const accountB = { ...CHATGPT, quirks: { accountId: "acct_b" } };
    expect(JSON.stringify(await replayed(accountA, accountA))).toContain(
      "opaque",
    );
    for (const to of [
      accountB,
      { ...accountA, model: "gpt-6.2" },
      { ...OPENAI, quirks: accountA.quirks },
    ]) {
      const input = JSON.stringify(await replayed(accountA, to));
      expect(input).toContain("Done");
      expect(input).not.toContain("opaque");
    }
  });

  test("reasoning from a custom Responses endpoint is not sent to OpenAI", async () => {
    const custom = { ...OPENAI, baseURL: "https://gateway.example/v1" };
    const input = JSON.stringify(await replayed(custom, OPENAI));
    expect(input).toContain("Done");
    expect(input).not.toContain("opaque");
  });

  for (const [provider, baseURL] of [
    ["anthropic", "https://api.anthropic.com"],
    ["google-genai", "https://generativelanguage.googleapis.com"],
    ["openai-compatible", "https://gateway.example/v1"],
  ] as const) {
    test(`reasoning sealed by ChatGPT is not sent to ${provider}`, async () => {
      const { turn } = await reply(CHATGPT, [
        { type: "response.reasoning_summary_text.delta", delta: "plan" },
        reasoned("opaque"),
        reasoned("opaque"),
        said("Done"),
        COMPLETED,
      ]);
      const { request } = await ask(
        { provider, baseURL, model: "other-model", key: "test-key" },
        [],
        [userTurn("Hello"), turn, userTurn("Next")],
      );
      const body = JSON.stringify(request.body);
      expect(body).toContain("Done");
      expect(body).not.toContain("opaque");
    });
  }
});

describe("incomplete responses", () => {
  const parses = shellCall("call_cut", '{"command":"rm -rf /tmp/a"}');
  const ended = (id: string, status: string): Event => ({
    type: "function_call",
    id,
    call_id: id,
    status,
  });
  for (const [label, cutCall, output] of [
    [
      "inside its command",
      shellCall("call_cut", '{"command":"rm -rf /tmp/a'),
      [],
    ],
    ["before its arguments", shellCall("call_cut", ""), []],
    [
      "and marked incomplete when it ends, though its arguments parse",
      [
        ...parses,
        {
          type: "response.output_item.done",
          item: ended("call_cut", "incomplete"),
        },
      ],
      [],
    ],
    [
      "and marked incomplete only in the final response, though its arguments parse",
      parses,
      [ended("call_whole", "completed"), ended("call_cut", "incomplete")],
    ],
    [
      "and marked incomplete in the final response under another item id",
      parses,
      [{ ...ended("call_cut", "incomplete"), id: "fc_other" }],
    ],
  ] as const) {
    test(`an agent whose call is cut off ${label} runs only the whole call and is asked again`, async () => {
      const replies = [
        [
          ...shellCall("call_whole", '{"command":"mkdir out"}'),
          ...cutCall,
          incomplete("max_output_tokens", output),
        ],
        [said("recovered"), COMPLETED],
      ];
      const inputs: unknown[] = [];
      const commands: string[] = [];
      const agent = createBuilderAgent({
        id: "builder/cut-off",
        systemPrompt: "Work.",
        model: OPENAI,
        fetch: async (_url, init) => {
          inputs.push(JsonObject.assert(init?.body)["input"]);
          return sse(replies[inputs.length - 1] ?? []);
        },
        target: {
          paths: { workspace: "/workspace" },
          hostPath: (path) => path,
          modelText: (text) => text,
          exec: async (command) => {
            commands.push(command);
            return { code: 0, output: "", timedOut: false };
          },
        },
      });
      try {
        const { reply: text, error } = await agent.send("Go");
        expect(error).toBeUndefined();
        expect(text).toBe("recovered");
      } finally {
        await agent.close();
      }
      expect(commands).toEqual(["mkdir out"]);
      expect(inputs).toHaveLength(2);
      expect(inputs[1]).toContainEqual({
        type: "function_call_output",
        call_id: "call_cut",
        output: expect.stringContaining("<error>"),
      });
    });
  }

  for (const [reason, stopReason] of [
    ["content_filter", "refusal"],
    ["max_output_tokens", "max-tokens"],
  ] as const) {
    test(`a reply cut short by ${reason} stops with ${stopReason}`, async () => {
      const output = await reply(CHATGPT, [said("Part"), incomplete(reason)]);
      expect(output.stopReason).toBe(stopReason);
    });
  }
});

test("citation offsets point into the whole reply when it has several text parts", async () => {
  const part = (text: string, start_index: number, end_index: number) => [
    { type: "response.content_part.added" },
    said(text),
    {
      type: "response.content_part.done",
      part: {
        type: "output_text",
        text,
        annotations: [
          {
            type: "url_citation",
            url: "https://example.com",
            start_index,
            end_index,
          },
        ],
      },
    },
  ];
  const { turn } = await reply(OPENAI, [
    ...part("Looking it up. ", 0, 7),
    ...part("The answer is 42.", 14, 16),
    reasoned("opaque"),
    ...part("Really 42.", 7, 9),
    COMPLETED,
  ]);
  expect(turn.content).toMatchObject([
    { type: "text", text: "Looking it up. The answer is 42." },
    { type: "redacted_thinking" },
    { type: "text", text: "Really 42." },
    { citedText: "Looking", textOffset: { start: 0, end: 7 } },
    { citedText: "42", textOffset: { start: 29, end: 31 } },
    { citedText: "42", textOffset: { start: 40, end: 42 } },
  ]);
  expect(textOf(turn).slice(40, 42)).toBe("42");
});

test("a run keeps its prompt cache key after compaction rewrites its first turn, and shares it with no other run", async () => {
  const keyOf = async (opening: string, runId: string) => {
    const turns = [userTurn(opening)];
    const { request } = await ask(CHATGPT, [COMPLETED], turns, runId);
    return request.body["prompt_cache_key"];
  };
  const before = await keyOf("Hello", "run-a");
  expect(before).toBeString();
  expect(await keyOf("Summary", "run-a")).toBe(before);
  expect(await keyOf("Hello", "run-b")).not.toBe(before);
});

test("strips streamed OpenAI citation markers across chunks without altering normal text", async () => {
  const chunks: string[] = [];
  const entity = '\ue200entity\ue202["company","OpenAI"]\ue201';
  const events = [
    said("Hi. "),
    said("See\ue200cite"),
    said("\ue202t0\ue201 "),
    said(`F\ue200filecite\ue202f0\ue201 ${entity} \ue200keep`),
    said("\ue200navlist\ue202n0"),
    COMPLETED,
  ];
  const { result } = await ask(CHATGPT, events, undefined, undefined, (d) => {
    if (d.type === "text") chunks.push(d.text);
  });
  if (!result.ok) throw new Error(result.error.message);
  expect(chunks).toEqual(["Hi. ", "See", " ", `F ${entity} `, "\ue200keep"]);
  expect(textOf(result.output.turn)).toBe(`Hi. See F ${entity} \ue200keep`);
});

test("adjusts url_citation offsets after stripping OpenAI citation markers", async () => {
  const raw = "First.\ue200cite\ue202t0\ue201 Second 42.";
  const at42 = raw.indexOf("42");
  const { turn } = await reply(CHATGPT, [
    { type: "response.content_part.added" },
    said(raw),
    {
      type: "response.content_part.done",
      part: {
        type: "output_text",
        text: raw,
        annotations: [
          {
            type: "url_citation",
            url: "https://a.test",
            title: "A",
            start_index: raw.indexOf("\ue200"),
            end_index: raw.indexOf("\ue201") + 1,
          },
          {
            type: "url_citation",
            url: "https://b.test",
            start_index: at42,
            end_index: at42 + 2,
          },
        ],
      },
    },
    COMPLETED,
  ]);
  expect(turn.content).toMatchObject([
    { type: "text", text: "First. Second 42." },
    { citedText: "A", source: { uri: "https://a.test", title: "A" } },
    { citedText: "42", textOffset: { start: 14, end: 16 } },
  ]);
  expect(turn.content[1]).not.toHaveProperty("textOffset");
});
