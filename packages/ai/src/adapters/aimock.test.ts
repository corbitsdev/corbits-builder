import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { LLMock } from "@copilotkit/aimock";
import type { InferenceDelta } from "@corbits-experimental/core-adapter-kit";
import {
  bytesReader,
  createBlobsMemory,
  type PortContext,
  type ToolDefinition,
  type Turn,
} from "@corbits-experimental/core-protocol";
import { type } from "arktype";
import { createModelInference, type Model } from "../index.ts";

const WEATHER_TOOL: ToolDefinition = {
  name: "get_weather",
  description: "Returns the current weather for a city.",
  inputSchema: {
    type: "object",
    properties: {
      city: { type: "string" },
      unit: { type: "string" },
    },
    required: ["city"],
  },
};

const RequestWithTools = type({ "tools?": "unknown[]" });

function makeContext(): PortContext {
  const blobs = createBlobsMemory();
  return {
    runId: "aimock-run",
    intentId: "aimock-intent",
    directorRef: "builder/aimock-test",
    bytes: bytesReader(blobs, "aimock-run"),
  };
}

function userTurn(text: string): Turn[] {
  return [
    {
      role: "user",
      content: [{ type: "text", text }],
      at: "2026-01-01T00:00:00.000Z",
    },
  ];
}

type AdapterCase = {
  readonly label: string;
  readonly expectedPath: string;
  readonly authHeader: string;
  readonly makeModel: (serverUrl: string) => Model;
  readonly expectedWebTools?: readonly Record<string, unknown>[];
};

const ADAPTER_CASES: readonly AdapterCase[] = [
  {
    label: "OpenAI Chat Completions (openai.ts)",
    expectedPath: "/v1/chat/completions",
    authHeader: "authorization",
    makeModel: (serverUrl) => ({
      provider: "openai-compatible",
      baseURL: `${serverUrl}/v1`,
      model: "gpt-4o-mini",
      key: "test-openai-key",
    }),
  },
  {
    label: "OpenAI Responses (responses.ts)",
    expectedPath: "/v1/responses",
    authHeader: "authorization",
    makeModel: (serverUrl) => ({
      provider: "openai-responses",
      baseURL: `${serverUrl}/v1`,
      model: "gpt-4.1-mini",
      key: "test-responses-key",
    }),
    expectedWebTools: [{ type: "web_search" }],
  },
  {
    label: "Anthropic Messages (anthropic.ts)",
    expectedPath: "/v1/messages",
    authHeader: "x-api-key",
    makeModel: (serverUrl) => ({
      provider: "anthropic",
      baseURL: serverUrl,
      model: "claude-sonnet-4-20250514",
      key: "test-anthropic-key",
    }),
    expectedWebTools: [
      { type: "web_search_20250305", name: "web_search" },
      { type: "web_fetch_20250910", name: "web_fetch" },
    ],
  },
  {
    label: "Google GenAI (google.ts)",
    expectedPath:
      "/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
    authHeader: "x-goog-api-key",
    makeModel: (serverUrl) => ({
      provider: "google-genai",
      baseURL: serverUrl,
      model: "gemini-2.5-flash",
      key: "test-google-key",
    }),
    expectedWebTools: [{ googleSearch: {} }, { urlContext: {} }],
  },
];

describe("aimock HTTP/SSE wire-protocol integration", () => {
  const mock = new LLMock({
    port: 0,
    host: "127.0.0.1",
    policy: { requiredHeaders: "enforce" },
  });
  let serverUrl = "";

  beforeAll(async () => {
    serverUrl = await mock.start();
  });

  afterAll(async () => {
    if (serverUrl) await mock.stop();
  });

  beforeEach(() => {
    mock.clearFixtures();
    mock.clearRequests();
  });

  for (const adapterCase of ADAPTER_CASES) {
    describe(adapterCase.label, () => {
      test("streams multi-chunk text deltas over loopback HTTP/SSE and sends expected wire request", async () => {
        const expectedText = "Hello from real loopback SSE!";
        mock.onMessage(
          "stream-text",
          { content: expectedText },
          { chunkSize: 5 },
        );

        const model = adapterCase.makeModel(serverUrl);
        const deltas: InferenceDelta[] = [];
        const inference = createModelInference(model, {
          onDelta: (delta) => deltas.push(delta),
        });

        const result = await inference.complete(
          {
            source: { sourceId: "default", model: model.model },
            turns: userTurn("stream-text"),
            tools: [],
          },
          makeContext(),
          new AbortController().signal,
        );

        if (!result.ok) {
          throw new Error(
            `Expected ok result for ${adapterCase.label}, got: ${result.error.message}`,
          );
        }

        const textDeltas = deltas.filter((delta) => delta.type === "text");
        expect(textDeltas.length).toBeGreaterThan(1);
        expect(textDeltas.map((delta) => delta.text).join("")).toBe(
          expectedText,
        );
        expect(result.output.stopReason).toBe("end");
        expect(result.output.turn.content).toEqual([
          { type: "text", text: expectedText },
        ]);

        const lastReq = mock.getLastRequest();
        expect(lastReq).not.toBeNull();
        expect(lastReq?.path).toBe(adapterCase.expectedPath);
        expect(lastReq?.body?.["model"]).toBe(model.model);
        expect(
          lastReq?.headers[adapterCase.authHeader]?.length,
        ).toBeGreaterThan(0);
      });

      test("declares tools on the wire, streams tool-call argument deltas, and parses JSON arguments", async () => {
        const expectedArgs = { city: "Paris", unit: "celsius" };
        mock.onMessage(
          "stream-tool",
          {
            toolCalls: [
              {
                name: "get_weather",
                arguments: JSON.stringify(expectedArgs),
              },
            ],
          },
          { chunkSize: 5 },
        );

        const model = adapterCase.makeModel(serverUrl);
        const deltas: InferenceDelta[] = [];
        const inference = createModelInference(model, {
          onDelta: (delta) => deltas.push(delta),
        });

        const result = await inference.complete(
          {
            source: { sourceId: "default", model: model.model },
            turns: userTurn("stream-tool"),
            tools: [WEATHER_TOOL],
          },
          makeContext(),
          new AbortController().signal,
        );

        if (!result.ok) {
          throw new Error(
            `Expected ok result for ${adapterCase.label}, got: ${result.error.message}`,
          );
        }

        const lastReq = mock.getLastRequest();
        expect(lastReq).not.toBeNull();
        expect(lastReq?.body).not.toBeNull();
        const normalizedTools = Array.isArray(lastReq?.body?.["tools"])
          ? lastReq.body["tools"]
          : [];
        expect(normalizedTools).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              type: "function",
              function: expect.objectContaining({ name: "get_weather" }),
            }),
          ]),
        );

        expect(result.output.stopReason).toBe("tool-use");
        const toolCallBlock = result.output.turn.content.find(
          (block) => block.type === "tool_call",
        );
        if (!toolCallBlock || toolCallBlock.type !== "tool_call") {
          throw new Error(
            `Expected tool_call block for ${adapterCase.label}, got: ${JSON.stringify(result.output.turn.content)}`,
          );
        }
        expect(toolCallBlock.id.length).toBeGreaterThan(0);
        expect(result.output.turn.content).toEqual([
          {
            type: "tool_call",
            id: toolCallBlock.id,
            name: "get_weather",
            arguments: expectedArgs,
          },
        ]);

        const toolDeltas = deltas.filter((delta) => delta.type === "tool_call");
        expect(toolDeltas.length).toBeGreaterThan(0);
        expect(toolDeltas.every((delta) => delta.name === "get_weather")).toBe(
          true,
        );
        expect(toolDeltas.every((delta) => delta.id === toolCallBlock.id)).toBe(
          true,
        );
        const joinedArgsJson = toolDeltas
          .map((delta) => delta.argumentsJson)
          .join("");
        expect(JSON.parse(joinedArgsJson)).toEqual(expectedArgs);
      });

      test("classifies HTTP 429 without provider error hints as retryable rate-limited", async () => {
        mock.onMessage("trigger-429", {
          error: { message: "slow down" },
          status: 429,
        });

        const model = adapterCase.makeModel(serverUrl);
        const inference = createModelInference(model);

        const result = await inference.complete(
          {
            source: { sourceId: "default", model: model.model },
            turns: userTurn("trigger-429"),
            tools: [],
          },
          makeContext(),
          new AbortController().signal,
        );

        if (result.ok) {
          throw new Error(
            `Expected error result for ${adapterCase.label}, got ok: ${JSON.stringify(result.output)}`,
          );
        }

        expect(mock.getRequests().length).toBe(1);
        expect(result.error.code).toBe("rate-limited");
        expect(result.error.retryable).toBe(true);
        expect(result.error.message).toContain("429");
      });

      test("returns non-retryable error on HTTP 401 unauthorized", async () => {
        mock.onMessage("trigger-401", {
          error: { message: "invalid api key" },
          status: 401,
        });

        const model = adapterCase.makeModel(serverUrl);
        const inference = createModelInference(model);

        const result = await inference.complete(
          {
            source: { sourceId: "default", model: model.model },
            turns: userTurn("trigger-401"),
            tools: [],
          },
          makeContext(),
          new AbortController().signal,
        );

        if (result.ok) {
          throw new Error(
            `Expected error result for ${adapterCase.label}, got ok: ${JSON.stringify(result.output)}`,
          );
        }

        expect(mock.getRequests().length).toBe(1);
        expect(result.error.retryable).toBe(false);
      });

      test("returns retryable error on HTTP 500 server error", async () => {
        mock.onMessage("trigger-500", {
          error: { message: "internal failure" },
          status: 500,
        });

        const model = adapterCase.makeModel(serverUrl);
        const inference = createModelInference(model);

        const result = await inference.complete(
          {
            source: { sourceId: "default", model: model.model },
            turns: userTurn("trigger-500"),
            tools: [],
          },
          makeContext(),
          new AbortController().signal,
        );

        if (result.ok) {
          throw new Error(
            `Expected error result for ${adapterCase.label}, got ok: ${JSON.stringify(result.output)}`,
          );
        }

        expect(mock.getRequests().length).toBe(1);
        expect(result.error.retryable).toBe(true);
      });

      test("fails cleanly when SSE stream is truncated mid-response", async () => {
        mock.onMessage(
          "trigger-truncate",
          {
            content:
              "This response will be cut off before the terminal SSE frame arrives.",
          },
          { chunkSize: 5, truncateAfterChunks: 1, interruptWith: "reset" },
        );

        const model = adapterCase.makeModel(serverUrl);
        const inference = createModelInference(model);

        const result = await inference.complete(
          {
            source: { sourceId: "default", model: model.model },
            turns: userTurn("trigger-truncate"),
            tools: [],
          },
          makeContext(),
          new AbortController().signal,
        );

        expect(mock.getRequests().length).toBe(1);
        expect(result.ok).toBe(false);
      });

      test("fails cleanly without hanging when request is aborted", async () => {
        mock.onMessage(
          "trigger-abort",
          { content: "Should never complete" },
          { latency: 2000 },
        );

        const model = adapterCase.makeModel(serverUrl);
        const inference = createModelInference(model);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 25);

        try {
          const result = await inference.complete(
            {
              source: { sourceId: "default", model: model.model },
              turns: userTurn("trigger-abort"),
              tools: [],
            },
            makeContext(),
            controller.signal,
          );
          expect(result.ok).toBe(false);
        } finally {
          clearTimeout(timer);
        }
      });
    });
  }

  for (const { message, retryable } of [
    { message: "Spend limit exhausted", retryable: false },
    { message: "Free usage limit reached", retryable: false },
    { message: "Rate limit exceeded, slow down", retryable: true },
  ]) {
    test(`classifies a Zen 429 "${message}" as retryable: ${String(retryable)}`, async () => {
      mock.onMessage("zen-429", { error: { message }, status: 429 });
      const inference = createModelInference(
        {
          provider: "openai-compatible",
          baseURL: "https://opencode.ai/inference/openai/v1",
          model: "zen-model",
          key: "test-zen-key",
        },
        {
          fetch: (url, init) =>
            fetch(
              url.replace("https://opencode.ai/inference/openai", serverUrl),
              init,
            ),
        },
      );

      const result = await inference.complete(
        {
          source: { sourceId: "default", model: "zen-model" },
          turns: userTurn("zen-429"),
          tools: [],
        },
        makeContext(),
        new AbortController().signal,
      );

      expect(result).toMatchObject({
        ok: false,
        error: {
          code: "rate-limited",
          retryable,
          message: expect.stringContaining(message),
        },
      });
    });
  }

  describe("hosted web tool wire injection", () => {
    const webCapableCases = ADAPTER_CASES.filter(
      (
        adapterCase,
      ): adapterCase is AdapterCase & {
        readonly expectedWebTools: readonly Record<string, unknown>[];
      } => adapterCase.expectedWebTools !== undefined,
    );

    for (const adapterCase of webCapableCases) {
      test(`${adapterCase.label} injects hosted web tools when web capabilities are enabled`, async () => {
        mock.onMessage("web-tools", { content: "Searched the web." });

        const model: Model = {
          ...adapterCase.makeModel(serverUrl),
          capabilities: { webSearch: true, webFetch: true },
        };
        const inference = createModelInference(model);

        const result = await inference.complete(
          {
            source: { sourceId: "default", model: model.model },
            turns: userTurn("web-tools"),
            tools: [],
          },
          makeContext(),
          new AbortController().signal,
        );

        if (!result.ok) {
          throw new Error(
            `Expected ok result for ${adapterCase.label}, got: ${result.error.message}`,
          );
        }

        const lastReq = mock.getLastRequest();
        expect(lastReq).not.toBeNull();
        const rawBody = RequestWithTools.assert(lastReq?.requestBody);
        expect(rawBody.tools).toEqual(
          expect.arrayContaining([...adapterCase.expectedWebTools]),
        );
      });
    }
  });
});
