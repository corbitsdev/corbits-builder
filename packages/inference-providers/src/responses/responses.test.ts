import { expect, test } from "bun:test";
import { createProvider } from "../provider.ts";
import {
  binding,
  call,
  callArguments,
  outputOf,
  replay,
  request,
  sse,
  streamed,
  textOf,
  userTurn,
} from "../test/replay.ts";
import { derivePromptCacheKey } from "./request.ts";

const AT = "2026-12-14T00:00:00.000Z";

const recorded = sse([
  { type: "response.created", response: { id: "resp_1" } },
  {
    type: "response.output_item.added",
    item: { type: "reasoning", id: "rs_1" },
  },
  {
    type: "response.reasoning_summary_text.delta",
    item_id: "rs_1",
    delta: "Check the file.",
  },
  {
    type: "response.output_item.done",
    item: { type: "reasoning", id: "rs_1", encrypted_content: "enc-1" },
  },
  {
    type: "response.output_item.added",
    item: { type: "message", id: "msg_1" },
  },
  { type: "response.output_text.delta", item_id: "msg_1", delta: "Reading " },
  { type: "response.output_text.delta", item_id: "msg_1", delta: "a.ts." },
  {
    type: "response.output_item.added",
    item: {
      type: "function_call",
      id: "fc_1",
      call_id: "call_1",
      name: "read_file",
      arguments: "",
    },
  },
  {
    type: "response.function_call_arguments.delta",
    item_id: "fc_1",
    delta: '{"path"',
  },
  {
    type: "response.function_call_arguments.delta",
    item_id: "fc_1",
    delta: ':"a.ts"}',
  },
  {
    type: "response.function_call_arguments.done",
    item_id: "fc_1",
    arguments: '{"path":"a.ts"}',
  },
  {
    type: "response.completed",
    response: {
      usage: {
        input_tokens: 100,
        output_tokens: 30,
        input_tokens_details: { cached_tokens: 60 },
        output_tokens_details: { reasoning_tokens: 12 },
      },
    },
  },
]);

const readFile = {
  name: "read_file",
  description: "Read a file.",
  inputSchema: {
    type: "object",
    properties: { path: { type: "string" } },
    required: ["path"],
  },
};

test("an OpenAI Responses stream becomes the turn with a tagged reasoning signature", async () => {
  const { fetch, sent } = replay([streamed(recorded)]);
  const provider = createProvider(
    binding("openai-responses", { model: "gpt-6.2-sol" }),
    fetch,
  );
  const { result, deltas } = await call(
    provider,
    request({ tools: [readFile] }),
  );
  const output = outputOf(result);
  expect(output.served).toEqual({
    sourceId: "role/coder",
    model: "gpt-6.2-sol",
  });
  expect(output.stopReason).toBe("tool-use");
  expect(output.usage).toEqual({
    input: 40,
    output: 30,
    cacheRead: 60,
    cacheWrite: 0,
    thinking: 12,
  });
  expect(output.turn.content).toEqual([
    {
      type: "thinking",
      thinking: "Check the file.",
      signature: "openai@api.openai.com:enc-1",
    },
    { type: "text", text: "Reading a.ts." },
    {
      type: "tool_call",
      id: "call_1",
      name: "read_file",
      arguments: { path: "a.ts" },
    },
  ]);
  expect(textOf(deltas)).toBe("Reading a.ts.");
  expect(callArguments(deltas)).toEqual({
    call_1: { name: "read_file", json: '{"path":"a.ts"}', opened: 1 },
  });
  const sentBody = sent[0]?.body ?? {};
  expect(sent[0]?.url).toBe("https://api.openai.com/v1/responses");
  expect(sent[0]?.headers.get("authorization")).toBe("Bearer sk-test-secret");
  expect(sentBody["tools"]).toEqual([
    {
      type: "function",
      name: "read_file",
      description: "Read a file.",
      parameters: readFile.inputSchema,
      strict: false,
    },
  ]);
  expect(sentBody["store"]).toBe(false);
  expect(sentBody["include"]).toEqual(["reasoning.encrypted_content"]);
  expect(sentBody["max_output_tokens"]).toBe(4000);
  expect(sentBody["prompt_cache_key"]).toBe(
    derivePromptCacheKey("role/coder", "gpt-6.2-sol", userTurn("Hello")),
  );
});

test("the prompt cache key is stable across a run's requests", () => {
  const first = userTurn("Build me a site");
  const longer = request({
    turns: [
      first,
      { role: "assistant", content: [{ type: "text", text: "Sure." }], at: AT },
      userTurn("More"),
    ],
  });
  expect(derivePromptCacheKey("role/coder", "m", first)).toBe(
    derivePromptCacheKey("role/coder", "m", longer.turns[0]),
  );
});

test("reasoning is replayed only to the backend and model that issued it", async () => {
  const { fetch, sent } = replay([streamed(recorded)]);
  const provider = createProvider(
    binding("openai-responses", { model: "gpt-6.2-sol" }),
    fetch,
  );
  const assistant = (model: string, signature: string) => ({
    role: "assistant" as const,
    content: [
      { type: "thinking" as const, thinking: "t", signature },
      { type: "text" as const, text: "a" },
    ],
    model,
    at: AT,
  });
  await call(
    provider,
    request({
      turns: [
        userTurn("one"),
        assistant("gpt-6.2-sol", "openai@api.openai.com:enc-ok"),
        userTurn("two"),
        assistant("gpt-6.2-sol", "xai@cli-chat-proxy.grok.com:enc-foreign"),
        userTurn("three"),
        assistant("gpt-6.1-sol", "openai@api.openai.com:enc-old-model"),
        userTurn("four"),
      ],
    }),
  );
  const input = (sent[0]?.body["input"] ?? []) as Record<string, unknown>[];
  const reasoning = input.filter((item) => item["type"] === "reasoning");
  expect(reasoning).toEqual([
    { type: "reasoning", summary: [], encrypted_content: "enc-ok" },
  ]);
});

test("max effort is each endpoint's top level", async () => {
  const efforts: unknown[] = [];
  for (const baseUrl of ["https://api.openai.com/v1", "https://api.x.ai/v1"]) {
    const { fetch, sent } = replay([streamed(recorded)]);
    await call(
      createProvider(
        binding("openai-responses", { baseUrl, effort: "max" }),
        fetch,
      ),
      request(),
    );
    efforts.push(sent[0]?.body["reasoning"]);
  }
  expect(efforts).toEqual([{ effort: "max" }, { effort: "xhigh" }]);
});

test("Codex is sent its headers, a wrapped developer prompt, parallel calls and no output cap", async () => {
  const { fetch, sent } = replay([streamed(recorded)]);
  const provider = createProvider(
    binding("codex", {
      model: "gpt-6.2-sol",
      credential: {
        type: "bearer",
        value: "chatgpt-token",
        accountId: "acct_1",
      },
      effort: "max",
      temperature: 0.3,
    }),
    fetch,
  );
  await call(
    provider,
    request({ tools: [readFile], options: { systemPrompt: "Build the app." } }),
  );
  const req = sent[0];
  expect(req?.url).toBe("https://chatgpt.com/backend-api/codex/responses");
  expect(req?.headers.get("authorization")).toBe("Bearer chatgpt-token");
  expect(req?.headers.get("chatgpt-account-id")).toBe("acct_1");
  const derived = derivePromptCacheKey(
    "role/coder",
    "gpt-6.2-sol",
    userTurn("Hello"),
  );
  expect(req?.headers.get("session_id")).toBe(derived ?? "");
  expect(req?.headers.get("openai-beta")).toBe("responses=experimental");
  expect(req?.headers.get("originator")).toBe("codex_cli_rs");
  const body = req?.body ?? {};
  const [lead] = body["input"] as Record<string, unknown>[];
  expect(lead?.["role"]).toBe("developer");
  const [part] = (lead?.["content"] ?? []) as { type: string; text: string }[];
  expect(part?.type).toBe("input_text");
  expect(part?.text).toContain("Build the app.");
  expect(part?.text).toContain("<builder_environment");
  expect(body["parallel_tool_calls"]).toBe(true);
  expect(body["prompt_cache_key"]).toBe(derived);
  expect(body["reasoning"]).toEqual({ effort: "high" });
  expect(body).not.toHaveProperty("max_output_tokens");
  expect(body).not.toHaveProperty("temperature");
  expect((body["tools"] as Record<string, unknown>[])[0]).not.toHaveProperty(
    "strict",
  );
});

test("xAI's proxy is sent the grok CLI's headers and flat text content", async () => {
  const { fetch, sent } = replay([streamed(recorded)]);
  const provider = createProvider(
    binding("xai", {
      model: "grok-4.7",
      credential: { type: "bearer", value: "xai-token", accountId: "user-9" },
    }),
    fetch,
  );
  await call(provider, request({ options: { systemPrompt: "Be brief." } }));
  const req = sent[0];
  expect(req?.url).toBe("https://cli-chat-proxy.grok.com/v1/responses");
  expect(req?.headers.get("x-grok-model-override")).toBe("grok-4.7");
  expect(req?.headers.get("x-grok-user-id")).toBe("user-9");
  expect(req?.headers.get("x-grok-client-version")).toBe("1.0.70");
  expect(req?.body["input"]).toEqual([
    { type: "message", role: "system", content: "Be brief." },
    { type: "message", role: "user", content: "Hello" },
  ]);
  expect(req?.body["reasoning"]).toEqual({ summary: "detailed" });
  expect(req?.body).toHaveProperty("prompt_cache_key");
  expect(req?.body).not.toHaveProperty("max_output_tokens");
});

test("a failed response is retried as transient, and a quota failure is final", async () => {
  const failed = (code: string) =>
    streamed(
      sse([
        {
          type: "response.failed",
          response: { error: { code, message: code } },
        },
      ]),
    );
  const transient = replay([failed("server_error"), streamed(recorded)]);
  outputOf(
    (await call(createProvider(binding("openai-responses"), transient.fetch)))
      .result,
  );
  expect(transient.sent).toHaveLength(2);

  const quota = replay([failed("insufficient_quota")]);
  const { result } = await call(
    createProvider(binding("openai-responses"), quota.fetch),
  );
  expect(result).toMatchObject({
    ok: false,
    error: { code: "model-quota", retryable: false },
  });
  expect(quota.sent).toHaveLength(1);
});

test("a response cut at the output cap stops for max-tokens", async () => {
  const stream = sse([
    { type: "response.output_text.delta", item_id: "m", delta: "Partial" },
    {
      type: "response.incomplete",
      response: { incomplete_details: { reason: "max_output_tokens" } },
    },
  ]);
  const { fetch } = replay([streamed(stream)]);
  const { result } = await call(
    createProvider(binding("openai-responses"), fetch),
  );
  expect(outputOf(result).stopReason).toBe("max-tokens");
});
