import { describe, expect, test } from "bun:test";
import type {
  Fetch,
  InferenceDelta,
} from "@corbits-experimental/core-adapter-kit";
import {
  bytesReader,
  createBlobsMemory,
  putInto,
  type PortContext,
  type Turn,
} from "@corbits-experimental/core-protocol";
import { type } from "arktype";
import {
  adapterFamily,
  createAnthropicInference,
  createGoogleInference,
  createModelInference,
  createOpenaiInference,
  createResponsesInference,
  DEFAULT_MAX_OUTPUT_TOKENS,
  gatewayHeaders,
  modelWebCapabilities,
  normalizeAnthropicTurns,
  normalizeCompatSse,
  searchTools,
  type Model,
} from "../index.ts";

const JsonObject = type("Record<string, unknown>");

function makeModel(provider: string, baseURL: string, model: string): Model {
  return { provider, baseURL, model, key: "test-key" };
}

function makeContext(blobs = createBlobsMemory()): PortContext {
  return {
    runId: "test-run",
    intentId: "test-intent",
    directorRef: "builder/test",
    bytes: bytesReader(blobs, "test-run"),
  };
}

function sseResponse(
  events: readonly string[],
  contentType = "text/event-stream",
): Response {
  const payload = events.map((data) => `data: ${data}\n\n`).join("");
  return new Response(payload, {
    status: 200,
    headers: { "content-type": contentType },
  });
}

const SAMPLE_TURNS: Turn[] = [
  {
    role: "user",
    content: [{ type: "text", text: "Hello" }],
    at: "2026-01-01T00:00:00.000Z",
  },
];

type NativeFamily = NonNullable<ReturnType<typeof adapterFamily>>;

const NATIVE_CASES: readonly [
  label: string,
  model: Model,
  family: NativeFamily,
][] = [
  [
    "native OpenAI Responses",
    makeModel("openai-responses", "https://api.openai.com/v1", "gpt-6.2-sol"),
    "openai",
  ],
  [
    "native ChatGPT Codex",
    makeModel("codex", "https://chatgpt.com/backend-api", "gpt-6.2-sol"),
    "openai",
  ],
  [
    "native Anthropic",
    makeModel("anthropic", "https://api.anthropic.com", "claude-opus-5-5"),
    "anthropic",
  ],
  [
    "native Google GenAI",
    makeModel(
      "google-genai",
      "https://generativelanguage.googleapis.com",
      "gemini-4-argon",
    ),
    "google",
  ],
  [
    "native xAI",
    makeModel("openai-responses", "https://api.x.ai/v1", "grok-4"),
    "xai",
  ],
];

const GATEWAY_CASES: readonly [label: string, model: Model][] = [
  [
    "Nebius Qwen3",
    makeModel(
      "openai-compatible",
      "https://api.studio.nebius.com/v1",
      "Qwen/Qwen3-235B-A22B",
    ),
  ],
  [
    "OpenRouter Qwen3-Coder",
    makeModel(
      "openai-compatible",
      "https://openrouter.ai/api/v1",
      "qwen/qwen3-coder",
    ),
  ],
  [
    "Fireworks Qwen3",
    makeModel(
      "openai-compatible",
      "https://api.fireworks.ai/inference/v1",
      "accounts/fireworks/models/qwen3-235b-a22b",
    ),
  ],
  [
    "Hugging Face Qwen2.5",
    makeModel(
      "openai-compatible",
      "https://router.huggingface.co/v1",
      "Qwen/Qwen2.5-Coder-32B-Instruct",
    ),
  ],
  [
    "Ollama QwQ",
    makeModel("openai-compatible", "http://127.0.0.1:11434/v1", "qwq:32b"),
  ],
  [
    "DeepSeek API",
    makeModel(
      "openai-compatible",
      "https://api.deepseek.com/v1",
      "deepseek-reasoner",
    ),
  ],
  [
    "Moonshot Kimi K2",
    makeModel(
      "openai-compatible",
      "https://api.moonshot.ai/v1",
      "kimi-k2-thinking",
    ),
  ],
  [
    "OpenRouter Z.ai GLM-4.6",
    makeModel(
      "openai-compatible",
      "https://openrouter.ai/api/v1",
      "z-ai/glm-4.6",
    ),
  ],
  [
    "Fireworks Llama 4",
    makeModel(
      "openai-compatible",
      "https://api.fireworks.ai/inference/v1",
      "accounts/fireworks/models/llama4-maverick-instruct-basic",
    ),
  ],
  [
    "OpenRouter Claude",
    makeModel(
      "openai-compatible",
      "https://openrouter.ai/api/v1",
      "anthropic/claude-sonnet-4",
    ),
  ],
  [
    "OpenRouter GPT-4.1",
    makeModel(
      "openai-compatible",
      "https://openrouter.ai/api/v1",
      "openai/gpt-4.1",
    ),
  ],
  [
    "OpenRouter Gemini",
    makeModel(
      "openai-compatible",
      "https://openrouter.ai/api/v1",
      "google/gemini-2.5-pro",
    ),
  ],
  [
    "OpenRouter Grok",
    makeModel(
      "openai-compatible",
      "https://openrouter.ai/api/v1",
      "x-ai/grok-4",
    ),
  ],
  [
    "Unknown OpenAI-compatible",
    makeModel(
      "openai-compatible",
      "https://example.invalid/v1",
      "devstral-medium-2",
    ),
  ],
];

describe("adapter family detection and native search isolation", () => {
  for (const [label, model, family] of NATIVE_CASES) {
    test(`${label} resolves native search and adapter family`, () => {
      expect(adapterFamily(model)).toBe(family);
      expect(modelWebCapabilities(model).webSearch).toBe(true);
    });
  }

  for (const [label, model] of GATEWAY_CASES) {
    test(`${label} has no native search`, () => {
      expect(adapterFamily(model)).toBeUndefined();
      expect(modelWebCapabilities(model).webSearch).toBe(false);
    });
  }

  test("Anthropic proxy has no native search", () => {
    const proxy = makeModel(
      "anthropic",
      "https://litellm.internal.example/anthropic",
      "claude-sonnet-5-5",
    );
    expect(adapterFamily(proxy)).toBeUndefined();
    expect(modelWebCapabilities(proxy).webSearch).toBe(false);
  });
});

describe("Anthropic Core adapter wrapper", () => {
  test("injects hosted web tools for native Anthropic, defaults max_tokens, and streams deltas", async () => {
    let sentBody: Record<string, unknown> = {};
    const deltas: InferenceDelta[] = [];
    const mockFetch: Fetch = async (_url, init) => {
      sentBody = JsonObject.assert(
        JSON.parse(typeof init?.body === "string" ? init.body : "{}"),
      );
      return sseResponse([
        JSON.stringify({
          type: "message_start",
          message: {
            model: "claude-opus-5-5",
            usage: { input_tokens: 12, output_tokens: 0 },
          },
        }),
        JSON.stringify({
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" },
        }),
        JSON.stringify({
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "Hello Anthropic" },
        }),
        JSON.stringify({
          type: "message_delta",
          delta: { stop_reason: "end_turn" },
          usage: { output_tokens: 4 },
        }),
        JSON.stringify({ type: "message_stop" }),
      ]);
    };

    const model = makeModel(
      "anthropic",
      "https://api.anthropic.com",
      "claude-opus-5-5",
    );
    const inference = createAnthropicInference(model, {
      fetch: mockFetch,
      onDelta: (delta) => deltas.push(delta),
    });

    const result = await inference.complete(
      {
        source: { sourceId: "default", model: model.model },
        turns: SAMPLE_TURNS,
        tools: [],
      },
      makeContext(),
      new AbortController().signal,
    );

    if (!result.ok) {
      throw new Error(`Expected ok result, got ${result.error.message}`);
    }
    expect(result.output.turn.content).toEqual([
      { type: "text", text: "Hello Anthropic" },
    ]);
    expect(result.output.usage.input).toBe(12);
    expect(result.output.usage.output).toBe(4);
    expect(deltas).toEqual([{ type: "text", text: "Hello Anthropic" }]);
    expect(sentBody["max_tokens"]).toBe(DEFAULT_MAX_OUTPUT_TOKENS);
    const tools = sentBody["tools"] as Array<{ name?: string }>;
    expect(tools.map((t) => t.name)).toEqual(["web_search", "web_fetch"]);
  });

  test("normalizes text/* document blobs into plain text blocks and strips citations", async () => {
    const blobs = createBlobsMemory();
    const put = await putInto(blobs, "test-run")(
      new TextEncoder().encode("alpha=1\nbeta=2"),
      "text/plain",
    );
    const turns: Turn[] = [
      {
        role: "user",
        at: "2026-01-01T00:00:00.000Z",
        content: [
          {
            type: "document",
            title: "config.env",
            source: { kind: "blob", ...put },
          },
          {
            type: "citation",
            citedText: "old",
            source: { uri: "https://example.com" },
          },
        ],
      },
    ];
    const normalized = await normalizeAnthropicTurns(
      turns,
      bytesReader(blobs, "test-run"),
    );
    expect(normalized[0]?.content).toEqual([
      { type: "text", text: "config.env\n\nalpha=1\nbeta=2" },
    ]);
  });

  test("ignores server tool deltas and keeps each web citation once", async () => {
    const api = "https://api.anthropic.com";
    const claude = makeModel("anthropic", api, "claude-opus-5-5");
    const citation = { url: api, title: "A", cited_text: "fact" };
    const result = await createModelInference(claude, {
      fetch: async () =>
        sseResponse([
          JSON.stringify({
            type: "content_block_start",
            index: 0,
            content_block: { type: "server_tool_use", name: "web_search" },
          }),
          JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: { type: "input_json_delta", partial_json: '{"query":"x"}' },
          }),
          JSON.stringify({
            type: "content_block_start",
            index: 1,
            content_block: { type: "text", text: "Answer" },
          }),
          JSON.stringify({
            type: "content_block_delta",
            index: 1,
            delta: { type: "citations_delta", citation },
          }),
          JSON.stringify({
            type: "content_block_delta",
            index: 1,
            delta: { type: "citations_delta", citation },
          }),
          JSON.stringify({ type: "message_stop" }),
        ]),
    }).complete(
      {
        source: { sourceId: "default", model: claude.model },
        turns: SAMPLE_TURNS,
        tools: [],
      },
      makeContext(),
      new AbortController().signal,
    );
    expect(result.ok && result.output.turn.content).toEqual([
      { type: "text", text: "Answer" },
      { type: "citation", citedText: "fact", source: { uri: api, title: "A" } },
    ]);
  });

  test("fails on tool input deltas outside a tool or server block", async () => {
    const claude = makeModel(
      "anthropic",
      "https://api.anthropic.com",
      "claude-opus-5-5",
    );
    for (const block of [{ type: "text" }, { name: "untyped_tool" }]) {
      const result = await createModelInference(claude, {
        fetch: async () =>
          sseResponse([
            JSON.stringify({
              type: "content_block_start",
              index: 0,
              content_block: block,
            }),
            JSON.stringify({
              type: "content_block_delta",
              index: 0,
              delta: {
                type: "input_json_delta",
                partial_json: '{"query":"x"}',
              },
            }),
            JSON.stringify({ type: "message_stop" }),
          ]),
      }).complete(
        {
          source: { sourceId: "default", model: claude.model },
          turns: SAMPLE_TURNS,
          tools: [],
        },
        makeContext(),
        new AbortController().signal,
      );
      expect(!result.ok && result.error.message).toBe(
        "anthropic stream: input_json_delta for a block of another type",
      );
    }
  });

  test("drops unsigned thinking and the assistant turns it empties", async () => {
    const unsigned = { type: "thinking", thinking: "plan" } as const;
    const signed = { ...unsigned, signature: "sig" };
    const redacted = { type: "redacted_thinking", data: "blob" } as const;
    const turn = (...content: Turn["content"]): Turn => ({
      role: "assistant",
      at: "2026-01-01T00:00:00.000Z",
      content,
    });
    const turns = [turn(unsigned), turn(unsigned, signed, redacted)];
    expect(await normalizeAnthropicTurns(turns, makeContext().bytes)).toEqual([
      turn(signed, redacted),
    ]);
  });

  test("binds adaptive thinking on native Anthropic only, with or without web tools", async () => {
    const api = "https://api.anthropic.com";
    const claude = makeModel("anthropic", api, "claude-opus-5-5");
    const beta = "thinking-binding-controls-2026-08-01";
    const block_binding = { prefix_mismatch_behavior: "drop_block" };
    const capabilities = { webSearch: false, webFetch: false };
    const webTools = ["web_search", "web_fetch"];
    for (const [model, sentBeta, expectedThinking, expectedTools] of [
      [claude, beta, { type: "adaptive", block_binding }, webTools],
      [
        { ...claude, capabilities },
        beta,
        { type: "adaptive", block_binding },
        undefined,
      ],
      [
        { ...claude, baseURL: "https://proxy.example" },
        null,
        { type: "adaptive" },
        undefined,
      ],
      [
        { ...claude, model: "claude-sonnet-4-5" },
        null,
        { type: "enabled", budget_tokens: 24576 },
        webTools,
      ],
      [
        { ...claude, model: "claude-sonnet-4-5", capabilities },
        null,
        { type: "enabled", budget_tokens: 24576 },
        undefined,
      ],
    ] as const) {
      let sent = new Request(api);
      await createModelInference(model, {
        fetch: async (url, init) => {
          sent = new Request(url, init);
          return sseResponse([JSON.stringify({ type: "message_stop" })]);
        },
      }).complete(
        {
          source: { sourceId: "default", model: model.model },
          turns: SAMPLE_TURNS,
          tools: [],
          options: { effort: "high" },
        },
        makeContext(),
        new AbortController().signal,
      );
      expect(sent.headers.get("anthropic-beta")).toBe(sentBeta);
      const { thinking, tools } = JsonObject.assert(await sent.json());
      expect(thinking).toEqual(expectedThinking);
      const toolNames = Array.isArray(tools)
        ? tools.map((entry) => JsonObject.assert(entry)["name"])
        : undefined;
      expect(toolNames).toEqual(expectedTools);
    }
  });
});

describe("OpenAI-compatible Core adapter wrapper", () => {
  test("points only native OpenAI Chat tool rejections to OpenAI Responses", async () => {
    const wire =
      "Function tools with reasoning_effort are not supported for gpt-6.2-sol in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'.";
    for (const [baseURL, shown] of [
      [
        "https://api.openai.com/v1",
        "gpt-6.2-sol cannot use tools through OpenAI Chat Completions. In Settings, select OpenAI Responses for this provider, then try again.",
      ],
      ["https://gateway.example/v1", `openai 400: ${wire}`],
    ] as const) {
      const model = makeModel("openai-compatible", baseURL, "gpt-6.2-sol");
      const result = await createModelInference(model, {
        fetch: async () =>
          Response.json({ error: { message: wire } }, { status: 400 }),
      }).complete(
        {
          source: { sourceId: "default", model: model.model },
          turns: SAMPLE_TURNS,
          tools: [],
          options: { effort: "high" },
        },
        makeContext(),
        new AbortController().signal,
      );
      expect(!result.ok && result.error.message).toBe(shown);
    }
  });
  test("strips null role/tool_calls, maps thinking to reasoning_content, adds OpenRouter header, and streams deltas", async () => {
    let sentHeaders: Record<string, string> = {};
    const deltas: InferenceDelta[] = [];
    const mockFetch: Fetch = async (_url, init) => {
      sentHeaders = Object.fromEntries(new Headers(init?.headers).entries());
      return sseResponse([
        JSON.stringify({
          id: "chatcmpl-1",
          model: "z-ai/glm-4.6",
          choices: [
            {
              index: 0,
              delta: {
                role: null,
                tool_calls: null,
                thinking: "step 1",
                content: null,
              },
              finish_reason: null,
            },
          ],
        }),
        JSON.stringify({
          id: "chatcmpl-1",
          model: "z-ai/glm-4.6",
          choices: [
            { index: 0, delta: { content: "Answer" }, finish_reason: "stop" },
          ],
          usage: { prompt_tokens: 15, completion_tokens: 6 },
        }),
        "[DONE]",
      ]);
    };

    const model = makeModel(
      "openai-compatible",
      "https://openrouter.ai/api/v1",
      "z-ai/glm-4.6",
    );
    const inference = createOpenaiInference(model, {
      fetch: mockFetch,
      onDelta: (delta) => deltas.push(delta),
    });

    const result = await inference.complete(
      {
        source: { sourceId: "default", model: model.model },
        turns: SAMPLE_TURNS,
        tools: [],
      },
      makeContext(),
      new AbortController().signal,
    );

    if (!result.ok) {
      throw new Error(`Expected ok result, got ${result.error.message}`);
    }
    expect(sentHeaders["x-title"]).toBe("Corbits Builder");
    expect(deltas).toEqual([
      { type: "thinking", thinking: "step 1" },
      { type: "text", text: "Answer" },
    ]);
    expect(result.output.turn.content).toEqual([
      { type: "thinking", thinking: "step 1" },
      { type: "text", text: "Answer" },
    ]);

    const emptyReasoningChunk = JSON.stringify({
      choices: [
        {
          index: 0,
          delta: { reasoning_content: "", thinking: "fallback thought" },
        },
      ],
    });
    expect(normalizeCompatSse(emptyReasoningChunk)).toContain(
      '"reasoning_content":"fallback thought"',
    );
    expect(
      gatewayHeaders("https://openrouter.ai/api/v1/chat/completions"),
    ).toEqual({ "X-Title": "Corbits Builder" });
    expect(
      gatewayHeaders("https://router.huggingface.co/v1/chat/completions"),
    ).toEqual({});
    expect(gatewayHeaders("not-a-url")).toEqual({});
  });

  async function streamOpenaiText(chunks: readonly string[]): Promise<string> {
    const mockFetch: Fetch = async () =>
      sseResponse([
        ...chunks.map((content, idx) =>
          JSON.stringify({
            id: "chatcmpl-think",
            model: "Qwen/Qwen3-235B-A22B",
            choices: [
              {
                index: 0,
                delta: { content },
                finish_reason: idx === chunks.length - 1 ? "stop" : null,
              },
            ],
          }),
        ),
        "[DONE]",
      ]);
    const model = makeModel(
      "openai-compatible",
      "https://api.studio.nebius.com/v1",
      "Qwen/Qwen3-235B-A22B",
    );
    const result = await createOpenaiInference(model, {
      fetch: mockFetch,
    }).complete(
      {
        source: { sourceId: "default", model: model.model },
        turns: SAMPLE_TURNS,
        tools: [],
      },
      makeContext(),
      new AbortController().signal,
    );
    if (!result.ok) {
      throw new Error(`Expected ok result, got ${result.error.message}`);
    }
    return result.output.turn.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("");
  }

  test("strips stray leading </think> and following newlines", async () => {
    expect(await streamOpenaiText(["</think>", "\n\nHello", " world"])).toBe(
      "Hello world",
    );
    const oneShot = JSON.stringify({
      choices: [{ index: 0, delta: { content: "</think>\n\nHi" } }],
    });
    expect(normalizeCompatSse(oneShot)).toContain('"content":"Hi"');
  });

  test("strips chunk-split leading <think>...</think> without index drift", async () => {
    expect(
      await streamOpenaiText([
        "<th",
        "ink>İ hidden ",
        "plan</TH",
        "INK>\n",
        "\nVisible",
      ]),
    ).toBe("Visible");
  });

  test("preserves literal <think> and </think> in markdown code fences", async () => {
    const fenced = "Example:\n```xml\n<think>kept</think>\n```";
    expect(
      await streamOpenaiText([
        "Example:\n```xml\n",
        "<think>kept</think>\n",
        "```",
      ]),
    ).toBe(fenced);
  });

  test("leaves normal streamed text untouched", async () => {
    expect(await streamOpenaiText(["Hello ", "<div", ">world</div>"])).toBe(
      "Hello <div>world</div>",
    );
  });
});

describe("Responses and Google GenAI Core adapters", () => {
  test("createResponsesInference handles xAI spanless citations, webSearch toggle, and deltas", async () => {
    let sentBody: Record<string, unknown> = {};
    const deltas: InferenceDelta[] = [];
    const mockFetch: Fetch = async (_url, init) => {
      sentBody = JsonObject.assert(
        JSON.parse(typeof init?.body === "string" ? init.body : "{}"),
      );
      return sseResponse([
        JSON.stringify({
          type: "response.output_text.delta",
          delta: "Hello xAI",
        }),
        JSON.stringify({
          type: "response.content_part.done",
          part: {
            type: "output_text",
            text: "Hello xAI",
            annotations: [
              {
                type: "url_citation",
                url: "https://example.com",
                title: "Example",
              },
            ],
          },
        }),
        JSON.stringify({
          type: "response.completed",
          response: {
            model: "grok-4",
            usage: { input_tokens: 10, output_tokens: 5 },
          },
        }),
      ]);
    };

    const model = makeModel(
      "openai-responses",
      "https://api.x.ai/v1",
      "grok-4",
    );
    const inference = createResponsesInference(model, {
      fetch: mockFetch,
      onDelta: (delta) => deltas.push(delta),
    });

    const result = await inference.complete(
      {
        source: { sourceId: "default", model: model.model },
        turns: SAMPLE_TURNS,
        tools: [],
      },
      makeContext(),
      new AbortController().signal,
    );

    if (!result.ok) {
      throw new Error(`Expected ok result, got ${result.error.message}`);
    }
    expect(deltas).toEqual([{ type: "text", text: "Hello xAI" }]);
    expect(sentBody["tools"]).toEqual([{ type: "web_search" }]);
    expect(sentBody["prompt_cache_key"]).toBeUndefined();
    expect(sentBody["parallel_tool_calls"]).toBeUndefined();
    expect(result.output.turn.content).toEqual([
      { type: "text", text: "Hello xAI" },
      {
        type: "citation",
        citedText: "Example",
        source: { uri: "https://example.com", title: "Example" },
      },
    ]);
  });

  test("createResponsesInference sends sticky prompt_cache_key, session_id, parallel_tool_calls, and strict:false for ChatGPT and OpenAI Responses", async () => {
    const requests: Array<{
      headers: Headers;
      body: Record<string, unknown>;
    }> = [];
    const mockFetch: Fetch = async (_url, init) => {
      requests.push({
        headers: new Headers(init?.headers),
        body: JsonObject.assert(
          JSON.parse(typeof init?.body === "string" ? init.body : "{}"),
        ),
      });
      return sseResponse([
        JSON.stringify({
          type: "response.output_text.delta",
          delta: "Done",
        }),
        JSON.stringify({
          type: "response.completed",
          response: {
            model: "gpt-6.2-sol",
            usage: { input_tokens: 10, output_tokens: 2 },
          },
        }),
      ]);
    };

    const shellTool = {
      name: "shell",
      description: "Run a shell command",
      inputSchema: {
        type: "object",
        properties: { command: { type: "string" } },
      },
    };
    const chatGptModel = {
      ...makeModel("codex", "https://chatgpt.com/backend-api", "gpt-6.2-sol"),
      quirks: { chatgptAccountId: "acct_123" },
    };
    const chatGpt = createResponsesInference(chatGptModel, {
      fetch: mockFetch,
    });

    await chatGpt.complete(
      {
        source: { sourceId: "default", model: chatGptModel.model },
        turns: SAMPLE_TURNS,
        tools: [shellTool],
        options: { systemPrompt: "Prompt v1" },
      },
      makeContext(),
      new AbortController().signal,
    );
    await chatGpt.complete(
      {
        source: { sourceId: "default", model: chatGptModel.model },
        turns: [
          ...SAMPLE_TURNS,
          {
            role: "assistant",
            content: [{ type: "text", text: "Done" }],
            at: "2026-04-01T00:00:01.000Z",
          },
          {
            role: "user",
            content: [{ type: "text", text: "Next" }],
            at: "2026-04-01T00:00:02.000Z",
          },
        ],
        tools: [shellTool],
        options: { systemPrompt: "Prompt v2 after saved rule" },
      },
      makeContext(),
      new AbortController().signal,
    );

    const first = requests[0]!;
    const second = requests[1]!;
    expect(first.body["prompt_cache_key"]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(second.body["prompt_cache_key"]).toBe(
      first.body["prompt_cache_key"],
    );
    expect(first.headers.get("session_id")).toBe(
      String(first.body["prompt_cache_key"]),
    );
    expect(second.headers.get("session_id")).toBe(
      String(first.body["prompt_cache_key"]),
    );
    expect(first.headers.get("openai-beta")).toBe("responses=experimental");
    expect(first.headers.get("originator")).toBe("codex_cli_rs");
    expect(first.headers.get("chatgpt-account-id")).toBe("acct_123");
    expect(first.body["parallel_tool_calls"]).toBe(true);
    expect(first.body["store"]).toBe(false);
    expect(first.body["tools"]).toEqual([
      {
        type: "function",
        name: "shell",
        description: "Run a shell command",
        parameters: shellTool.inputSchema,
        strict: false,
      },
      { type: "web_search" },
    ]);

    const openaiModel = makeModel(
      "openai-responses",
      "https://api.openai.com/v1",
      "gpt-6.2-sol",
    );
    await createResponsesInference(openaiModel, { fetch: mockFetch }).complete(
      {
        source: { sourceId: "default", model: openaiModel.model },
        turns: SAMPLE_TURNS,
        tools: [shellTool],
      },
      makeContext(),
      new AbortController().signal,
    );

    const openaiReq = requests[2]!;
    expect(openaiReq.body["prompt_cache_key"]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(openaiReq.headers.get("session_id")).toBeNull();
    expect(openaiReq.headers.get("openai-beta")).toBeNull();
    expect(openaiReq.body["parallel_tool_calls"]).toBe(true);
    expect(openaiReq.body["tools"]).toEqual([
      {
        type: "function",
        name: "shell",
        description: "Run a shell command",
        parameters: shellTool.inputSchema,
        strict: false,
      },
      { type: "web_search" },
    ]);
  });

  test("createGoogleInference injects web tools, normalizes omitted startIndex=0 grounding, and streams deltas", async () => {
    let sentBody: Record<string, unknown> = {};
    const deltas: InferenceDelta[] = [];
    const mockFetch: Fetch = async (_url, init) => {
      sentBody = JsonObject.assert(
        JSON.parse(typeof init?.body === "string" ? init.body : "{}"),
      );
      return sseResponse([
        JSON.stringify({
          modelVersion: "gemini-4-argon",
          candidates: [
            {
              content: {
                parts: [
                  { thought: true, text: "plan" },
                  { text: "Hello Gemini" },
                ],
              },
              groundingMetadata: {
                groundingChunks: [
                  { web: { uri: "https://example.org", title: "Example Org" } },
                ],
                groundingSupports: [
                  {
                    segment: { endIndex: 12, text: "Hello Gemini" },
                    groundingChunkIndices: [0],
                  },
                ],
              },
              finishReason: "STOP",
            },
          ],
          usageMetadata: {
            promptTokenCount: 20,
            cachedContentTokenCount: 5,
            candidatesTokenCount: 8,
            thoughtsTokenCount: 2,
          },
        }),
      ]);
    };

    const model = makeModel(
      "google-genai",
      "https://generativelanguage.googleapis.com",
      "gemini-4-argon",
    );
    const inference = createGoogleInference(model, {
      fetch: mockFetch,
      onDelta: (delta) => deltas.push(delta),
    });

    const result = await inference.complete(
      {
        source: { sourceId: "default", model: model.model },
        turns: SAMPLE_TURNS,
        tools: [],
      },
      makeContext(),
      new AbortController().signal,
    );

    if (!result.ok) {
      throw new Error(`Expected ok result, got ${result.error.message}`);
    }
    expect(deltas).toEqual([
      { type: "thinking", thinking: "plan" },
      { type: "text", text: "Hello Gemini" },
    ]);
    expect(sentBody["tools"]).toEqual([
      { googleSearch: {} },
      { urlContext: {} },
    ]);
    expect(result.output.usage).toEqual({
      input: 15,
      output: 10,
      cacheRead: 5,
      cacheWrite: 0,
      thinking: 2,
    });
    expect(result.output.turn.content).toEqual([
      { type: "thinking", thinking: "plan" },
      { type: "text", text: "Hello Gemini" },
      {
        type: "citation",
        citedText: "Hello Gemini",
        source: { uri: "https://example.org", title: "Example Org" },
        textOffset: { start: 0, end: 12 },
      },
    ]);
  });
});

describe("model web capabilities and Exa MCP searchTools fallback", () => {
  test("native models default to webSearch and webFetch true with empty searchTools", () => {
    for (const [, model] of NATIVE_CASES) {
      expect(modelWebCapabilities(model)).toEqual({
        webSearch: true,
        webFetch: true,
      });
      expect(searchTools(model)).toEqual([]);
    }
  });

  test("non-native models default to webSearch and webFetch false and auto-enable Exa fallback", () => {
    const qwen = makeModel(
      "openai-compatible",
      "https://api.studio.nebius.com/v1",
      "Qwen/Qwen3-235B-A22B",
    );
    expect(modelWebCapabilities(qwen)).toEqual({
      webSearch: false,
      webFetch: false,
    });
    expect(searchTools(qwen).map((tool) => tool.name)).toEqual([
      "search",
      "fetch",
    ]);
    expect(searchTools(qwen, { fallbackEnabled: false })).toEqual([]);
  });

  test("searchTools executes Exa search through Core createToolsMcp", async () => {
    const mockFetch: Fetch = async (_url, init) => {
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      const req = JsonObject.assert(
        JSON.parse(typeof init?.body === "string" ? init.body : "{}"),
      );
      const id = req["id"];
      if (req["method"] === "initialize") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion: "2025-03-26",
              capabilities: {},
              serverInfo: { name: "exa", version: "1.0" },
            },
          }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "mcp-session-id": "sess-1",
            },
          },
        );
      }
      if (req["method"] === "notifications/initialized") {
        return new Response(null, { status: 202 });
      }
      if (req["method"] === "tools/list") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              tools: [
                {
                  name: "web_search_exa",
                  description: "Search",
                  inputSchema: { type: "object" },
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (req["method"] === "tools/call") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                { type: "text", text: "1. Corbits Docs - https://corbits.dev" },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const qwen = makeModel(
      "openai-compatible",
      "https://api.studio.nebius.com/v1",
      "Qwen/Qwen3-235B-A22B",
    );
    const [search] = searchTools(qwen, { fetch: mockFetch });
    expect(search?.name).toBe("search");
    const answer = await search!.run({ query: "corbits docs" }, { cwd: "." });
    expect(answer).toEqual({
      content: "1. Corbits Docs - https://corbits.dev",
    });
  });
});
