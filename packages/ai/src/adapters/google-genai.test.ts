import { expect, test } from "bun:test";
import { LLMock } from "@copilotkit/aimock";
import {
  bytesReader,
  createBlobsMemory,
  type ContentBlock,
  type PortInput,
  type StopReason,
  type ToolDefinition,
  type Turn,
} from "@corbits-experimental/core-protocol";
import { type } from "arktype";
import { createBuilderAgent } from "../agent.ts";
import type { Effort } from "../catalog.ts";
import type { Model } from "../models.ts";
import {
  createModelInference,
  joinSignedText,
  modelWebCapabilities,
} from "./index.ts";

type Input = PortInput<"inference", "complete">;
type Json = Record<string, unknown>;
type ResultBlock = Extract<
  ContentBlock,
  { type: "tool_result" }
>["content"][number];

const AT = "2026-01-01T00:00:00.000Z";
const GOOGLE: Model = {
  provider: "google-genai",
  baseURL: "https://generativelanguage.googleapis.com",
  model: "gemini-4-neon",
  key: "test-google-key",
};
const TOOL: ToolDefinition = {
  name: "lookup",
  description: "Look up a city",
  inputSchema: { type: "object", additionalProperties: false },
};
const FUNCTION_TOOL = {
  functionDeclarations: [
    {
      name: TOOL.name,
      description: TOOL.description,
      parametersJsonSchema: TOOL.inputSchema,
    },
  ],
};
const CALL = {
  functionCall: { id: "0", name: TOOL.name, args: { city: "Paris" } },
  thoughtSignature: "sig-call",
};
const QUESTION: Turn = {
  role: "user",
  at: AT,
  content: [{ type: "text", text: "Look up Paris" }],
};
const INPUT: Input = {
  source: { sourceId: "default" },
  turns: [QUESTION],
  tools: [],
};
const CONTEXT = {
  runId: "google",
  intentId: "complete",
  directorRef: "builder/google-test",
  bytes: bytesReader(createBlobsMemory(), "google"),
};
const REQUEST = type("string.json.parse").to("Record<string, unknown>");
const BLOCKED = {
  promptFeedback: { blockReason: "SAFETY" },
};

function frame(parts: Json[], finishReason?: string): Json {
  return { candidates: [{ content: { parts }, finishReason }] };
}

function sse(events: Json[]): Response {
  return new Response(
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
  );
}

function complete(
  inference: ReturnType<typeof createModelInference>,
  input = INPUT,
) {
  return inference.complete(input, CONTEXT, new AbortController().signal);
}

async function request(
  events = [frame([], "STOP")],
  input: Partial<Input> = {},
  model: Partial<Model> = {},
) {
  let sent: RequestInit | undefined;
  const inference = createModelInference(
    { ...GOOGLE, ...model },
    {
      fetch: async (_url, init) => {
        sent = init;
        return sse(events);
      },
    },
  );
  const result = await complete(inference, { ...INPUT, ...input });
  return { body: REQUEST.assert(sent?.body), redirect: sent?.redirect, result };
}

function outputOf({ result }: Awaited<ReturnType<typeof request>>) {
  if (!result.ok) throw new Error(result.error.message);
  return result.output;
}

function resultTurn(callId: string, ...content: ResultBlock[]): Turn {
  return {
    role: "user",
    at: AT,
    content: [{ type: "tool_result", callId, content }],
  };
}

function response(id: string, name: string, output: string) {
  return { id, name, response: { output } };
}

function grounding(groundingMetadata: Json, finishReason?: string): Json {
  return { candidates: [{ groundingMetadata, finishReason }] };
}

test.each<[string, Effort, string]>([
  ["gemini-4-neon", "medium", "MEDIUM"],
  ["gemini-4-neon", "max", "XHIGH"],
  ["gemini-4-carbon", "max", "HIGH"],
  ["gemini-4-hydrogen", "max", "XHIGH"],
  ["gemini-3.8-flash", "low", "LOW"],
  ["gemini-3.5-flash-lite", "high", "HIGH"],
])("%s sends %s effort as %s", async (model, effort, thinkingLevel) => {
  const { body } = await request(undefined, {
    source: { sourceId: "default", model },
    tools: [TOOL],
    options: { effort, thinking: { enabled: true, budgetTokens: 8192 } },
  });
  expect(body["generationConfig"]).toEqual({
    thinkingConfig: { includeThoughts: true, thinkingLevel },
  });
  expect(body["tools"]).toEqual([
    FUNCTION_TOOL,
    { googleSearch: {} },
    { urlContext: {} },
  ]);
  expect(body["toolConfig"]).toEqual({
    includeServerSideToolInvocations: true,
  });
});

test("a saved Gemini 2.5 binding uses a thinking budget and leaves web tools to Builder", async () => {
  const model = { ...GOOGLE, model: "gemini-2.5-flash" };
  expect(modelWebCapabilities(model)).toEqual({
    webSearch: false,
    webFetch: false,
  });
  const { body } = await request(
    undefined,
    { tools: [TOOL], options: { effort: "low" } },
    { ...model, capabilities: { webSearch: true, webFetch: true } },
  );
  expect(body["tools"]).toEqual([FUNCTION_TOOL]);
  expect(body["toolConfig"]).toBeUndefined();
  expect(body["generationConfig"]).toEqual({
    thinkingConfig: { includeThoughts: true, thinkingBudget: 1024 },
  });
});

test.each<[string, Json, string]>([
  [
    "a blocked prompt without candidates",
    BLOCKED,
    "Google blocked the prompt: SAFETY",
  ],
  [
    "a SAFETY finish without text",
    frame([], "SAFETY"),
    "Google stopped the response: SAFETY",
  ],
])("an agent reports %s", async (_, event, reason) => {
  const agent = createBuilderAgent({
    id: "google-refusal",
    model: GOOGLE,
    systemPrompt: "You reply concisely.",
    fetch: async () => sse([event]),
  });
  try {
    const { reply } = await agent.send("Reply to this prompt");
    expect(reply).toBe(reason);
  } finally {
    await agent.close();
  }
});

test.each<[string, Json, StopReason]>([
  ["MAX_TOKENS", frame([], "MAX_TOKENS"), "max-tokens"],
  ["SAFETY", frame([], "SAFETY"), "refusal"],
  ["prompt block", BLOCKED, "refusal"],
])("drops an accumulated call after %s", async (_, terminal, stopReason) => {
  const frames = [frame([CALL, { text: "Partial" }]), terminal];
  const stream = await request(frames, { tools: [TOOL] });
  const output = outputOf(stream);
  expect(output.stopReason).toBe(stopReason);
  expect(output.turn.content).not.toContainEqual(
    expect.objectContaining({ type: "tool_call" }),
  );
});

test.each<[string, Json[], boolean]>([
  [
    "MALFORMED_FUNCTION_CALL",
    [frame([CALL]), frame([], "MALFORMED_FUNCTION_CALL")],
    true,
  ],
  ["CONTINUATION", [frame([CALL]), frame([], "CONTINUATION")], false],
  ["STOP", [frame([], "STOP"), frame([CALL])], false],
])(
  "fails without exposing calls after invalid %s sequence",
  async (reason, events, retryable) => {
    const { result } = await request(events);
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: "provider-error",
        retryable,
        message: expect.stringContaining(reason),
      },
    });
  },
);

test("groups parallel results in call order and matches reused IDs within each assistant turn", async () => {
  const locate = { functionCall: { id: "1", name: "locate", args: {} } };
  const verify = { functionCall: { id: "0", name: "verify", args: {} } };
  const first = outputOf(await request([frame([CALL, locate], "STOP")]));
  const second = outputOf(await request([frame([verify], "STOP")]));
  expect(first.stopReason).toBe("tool-use");
  const url = "https://example.com/map.png";
  const mediaType = "image/png";
  const picture = resultTurn("1", {
    type: "image",
    source: { kind: "url", url, mediaType },
  });
  const paris = resultTurn("0", { type: "text", text: "Paris" });
  const confirmed = resultTurn("0", { type: "text", text: "Confirmed" });
  const { body, redirect } = await request(undefined, {
    turns: [QUESTION, first.turn, picture, paris, second.turn, confirmed],
    tools: [TOOL],
  });
  expect(redirect).toBe("error");
  const fileData = { fileUri: url, mimeType: mediaType };
  const map = { ...response("1", "locate", ""), parts: [{ fileData }] };
  expect(body["contents"]).toEqual([
    { role: "user", parts: [{ text: "Look up Paris" }] },
    { role: "model", parts: [CALL, locate] },
    {
      role: "user",
      parts: [
        { functionResponse: response("0", "lookup", "Paris") },
        { functionResponse: map },
      ],
    },
    { role: "model", parts: [verify] },
    {
      role: "user",
      parts: [{ functionResponse: response("0", "verify", "Confirmed") }],
    },
  ]);
});

test("preserves Google state in replay and keeps it out of foreign requests", async () => {
  const text = "Café";
  const visible = { type: "text", text } satisfies ContentBlock;
  const search = { toolType: "GOOGLE_SEARCH_WEB" };
  const parts = [
    { thought: true, text: "Check spelling" },
    { thought: true, text: "Use the accent", thoughtSignature: "sig-thought" },
    { toolCall: search, thoughtSignature: "sig-search" },
    { toolResponse: search, thoughtSignature: "sig-result" },
    { text },
    { text: "", thoughtSignature: "sig-empty" },
  ];
  const uri = "https://example.com/cafe";
  const support = {
    segment: { text, endIndex: 5 },
    groundingChunkIndices: [1],
  };
  const generated = await request([
    { ...frame(parts), modelVersion: "opaque-model-alias" },
    grounding({ groundingChunks: [{}] }),
    grounding({ groundingChunks: [{ web: { uri } }] }),
    grounding({ groundingSupports: [support] }, "STOP"),
  ]);
  const { turn } = outputOf(generated);
  expect(turn.content.at(-1)).toEqual({
    type: "citation",
    citedText: text,
    source: { uri },
  });

  const foreign = JSON.stringify({ text: "Foreign opaque state" });
  const thought = {
    type: "thinking",
    thinking: "Claude reasoning",
    signature: "claude-sig",
  } satisfies ContentBlock;
  const redacted = {
    type: "redacted_thinking",
    data: foreign,
  } satisfies ContentBlock;
  const claude: Turn = {
    role: "assistant",
    at: AT,
    content: [thought, redacted, visible],
  };
  const turns = [QUESTION, turn, QUESTION, claude];
  const google = await request(undefined, { turns });
  const user = { role: "user", parts: [{ text: "Look up Paris" }] };
  expect(google.body["contents"]).toEqual([
    user,
    { role: "model", parts },
    user,
    { role: "model", parts: [{ text }] },
  ]);

  const claudeModel = { provider: "anthropic", model: "claude-sonnet-5-5" };
  const anthropic = await request([], { turns }, claudeModel);
  expect(anthropic.body["messages"]).toEqual([
    expect.objectContaining({ role: "user" }),
    { role: "assistant", content: [visible] },
    expect.objectContaining({ role: "user" }),
    { role: "assistant", content: [thought, redacted, visible] },
  ]);
  const chatModel = { provider: "openai-compatible", model: "gpt-4o" };
  const openai = await request([], { turns }, chatModel);
  expect(openai.body["messages"]).toEqual([
    { role: "user", content: "Look up Paris" },
    { role: "assistant", content: text },
    { role: "user", content: "Look up Paris" },
    { role: "assistant", content: text },
  ]);
});

test("a closed connection with an accumulated call and no finish reason is retryable", async () => {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => sse([frame([CALL])]),
  });
  try {
    const model = { ...GOOGLE, baseURL: server.url.origin };
    const result = await complete(createModelInference(model));
    expect(result).toMatchObject({
      ok: false,
      error: { code: "provider-error", retryable: true },
    });
  } finally {
    await server.stop(true);
  }
});

test("strict Gemini HTTP accepts a function result only when the call retains its signature", async () => {
  const mock = new LLMock({
    port: 0,
    host: "127.0.0.1",
    policy: { requiredHeaders: "enforce" },
    strict: true,
    logLevel: "silent",
  });
  const baseURL = await mock.start();
  try {
    mock.onToolResult("call-1", { content: "Found Paris." });
    mock.onMessage("Look up Paris", {
      toolCalls: [{ id: "call-1", name: TOOL.name, arguments: "{}" }],
    });
    const inference = createModelInference({ ...GOOGLE, baseURL });
    const input = { ...INPUT, tools: [TOOL] };
    const first = await complete(inference, input);
    if (!first.ok) throw new Error(first.error.message);
    const { turn } = first.output;
    const call = turn.content[0];
    if (call?.type !== "tool_call") throw new Error("Expected a function call");
    expect(call.signature).toEqual(expect.any(String));
    const result = resultTurn(call.id, { type: "text", text: "Paris" });
    const replay = await complete(inference, {
      ...input,
      turns: [QUESTION, turn, result],
    });
    expect(replay).toMatchObject({ ok: true, output: { stopReason: "end" } });

    const { signature: _, ...unsigned } = call;
    const rejected = await complete(inference, {
      ...input,
      turns: [QUESTION, { ...turn, content: [unsigned] }, result],
    });
    expect(rejected).toMatchObject({
      ok: false,
      error: {
        message: expect.stringContaining("missing a thought_signature"),
        retryable: false,
      },
    });
  } finally {
    await mock.stop();
  }
});

test("joins signed text across a split word and keeps neighboring unsigned text separate", () => {
  const signed = {
    type: "text",
    text: "om",
    signature: "sig",
  } satisfies ContentBlock;
  const prefix = { type: "text", text: "example.c" } satisfies ContentBlock;
  const suffix = { type: "text", text: " now." } satisfies ContentBlock;
  expect(joinSignedText([prefix, signed, suffix])).toEqual([
    { type: "text", text: "example.com now." },
  ]);
  expect(joinSignedText([prefix, suffix])).toEqual([prefix, suffix]);
});
