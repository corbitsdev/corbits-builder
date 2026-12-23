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
  putInto,
  type PortContext,
  type ToolDefinition,
  type Turn,
} from "@corbits-experimental/core-protocol";
import { type } from "arktype";
import { completeText } from "../complete-text.ts";
import { createModelInference, type Model } from "../index.ts";

type AdapterCase = {
  readonly label: string;
  readonly expectedPath: string;
  readonly authHeader: string;
  readonly makeModel: (serverUrl: string) => Model;
  readonly expectedWebTools?: readonly Record<string, unknown>[];
};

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
    label: "Google GenAI (google-genai.ts)",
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
      async function setupMedia(
        respond: (
          url: string | URL | Request,
          init: RequestInit | undefined,
          body: string,
          data: { imageData: string; pdfData: string },
        ) => Promise<Response>,
        onDelta?: (delta: InferenceDelta) => void,
      ) {
        const blobs = createBlobsMemory();
        const put = putInto(blobs, "aimock-run");
        const image = await put(Buffer.from("an image"), "image/png");
        const pdf = await put(Buffer.from("a document"), "application/pdf");
        const data = {
          imageData: btoa("an image"),
          pdfData: btoa("a document"),
        };
        const sent: string[] = [];
        const inference = createModelInference(
          adapterCase.makeModel(serverUrl),
          {
            ...(onDelta ? { onDelta } : {}),
            fetch: async (url, init) => {
              const body = await new Response(init?.body).text();
              sent.push(body);
              return respond(url, init, body, data);
            },
          },
        );
        const attached: Turn = {
          role: "user",
          content: [
            { type: "text", text: "Use this" },
            { type: "image", source: { kind: "blob", ...image } },
            { type: "document", source: { kind: "blob", ...pdf } },
          ],
          at: "2026-01-01T00:00:00.000Z",
        };
        const complete = (turns: Turn[]) =>
          inference.complete(
            { source: { sourceId: "default" }, turns, tools: [] },
            { ...makeContext(), bytes: bytesReader(blobs, "aimock-run") },
            new AbortController().signal,
          );
        return { ...data, sent, attached, complete };
      }

      test("a model that refuses an image and a PDF answers that turn and the next without them", async () => {
        mock.onMessage("Use this", { content: "Done." });
        mock.onMessage("And now?", { content: "Still here." });
        const { imageData, pdfData, sent, attached, complete } =
          await setupMedia(async (url, init, body, data) =>
            body.includes(data.imageData) || body.includes(data.pdfData)
              ? new Response("images and documents are not supported", {
                  status: 400,
                })
              : fetch(url, init),
          );

        const first = await complete([attached]);
        if (!first.ok) throw new Error(first.error.message);
        expect(sent).toHaveLength(2);
        expect(sent[0]).toContain(imageData);
        expect(sent[0]).toContain(pdfData);

        const next = await complete([
          attached,
          first.output.turn,
          ...userTurn("And now?"),
        ]);
        expect(next.ok).toBe(true);
        expect(sent).toHaveLength(3);
        expect(sent[2]).toContain("image omitted (image/png)");
        expect(sent[2]).toContain("document omitted (application/pdf)");
      });

      test("an unrelated invalid-request error does not retry without media even when naming image, document, or vision", async () => {
        for (const errorMessage of [
          "Your credit balance is too low",
          "Invalid value for parameter 'image': expected URL",
          "Missing required field 'document' in tool call",
          "Invalid JSON document in request schema",
          "Model cannot generate images",
          "Invalid parameter 'vision': expected boolean",
        ]) {
          const { sent, attached, complete } = await setupMedia(
            async () => new Response(errorMessage, { status: 400 }),
          );

          const result = await complete([attached]);
          expect(result).toMatchObject({
            ok: false,
            error: { code: "invalid-request" },
          });
          expect(sent).toHaveLength(1);
        }
      });

      test("an image rejection drops only images and preserves supported PDFs on later turns", async () => {
        mock.onMessage("Use this", { content: "Done." });
        mock.onMessage("And now?", { content: "Still here." });
        const { imageData, pdfData, sent, attached, complete } =
          await setupMedia(async (url, init, body, data) =>
            body.includes(data.imageData)
              ? new Response("model does not support images", { status: 400 })
              : fetch(url, init),
          );

        const first = await complete([attached]);
        if (!first.ok) throw new Error(first.error.message);
        expect(sent).toHaveLength(2);
        expect(sent[1]).not.toContain(imageData);
        expect(sent[1]).toContain(pdfData);

        const next = await complete([
          attached,
          first.output.turn,
          ...userTurn("And now?"),
        ]);
        expect(next.ok).toBe(true);
        expect(sent).toHaveLength(3);
        expect(sent[2]).toContain("image omitted (image/png)");
        expect(sent[2]).toContain(pdfData);
      });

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

      test.each<"reset" | "close">(["reset", "close"])(
        "fails when the SSE connection ends with %s before the terminal frame",
        async (interruptWith) => {
          mock.onMessage(
            "trigger-truncate",
            {
              content:
                "This response will be cut off before the terminal SSE frame arrives.",
            },
            { chunkSize: 5, truncateAfterChunks: 3, interruptWith },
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
          expect(result).toMatchObject({
            ok: false,
            error: { code: "provider-error", retryable: true },
          });
        },
      );

      test("answers a short text without web tools or a temperature, and undefined when it fails", async () => {
        mock.onMessage("trigger-short", { content: "Run Club" });
        const ask = (text: string) =>
          completeText(
            adapterCase.makeModel(serverUrl),
            { systemPrompt: "Name it.", text },
            new AbortController().signal,
          );
        expect(await ask("trigger-short")).toBe("Run Club");
        const sent = JSON.stringify(mock.getRequests()[0]?.body);
        expect(sent).not.toMatch(
          /web_search|web_fetch|googleSearch|urlContext|temperature/,
        );
        expect(await ask("trigger-unmatched")).toBeUndefined();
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

  test("ChatGPT gets a stateless request and the encrypted reasoning it issued", async () => {
    const inference = createModelInference(
      {
        provider: "chatgpt",
        baseURL: `${serverUrl}/backend-api`,
        model: "gpt-6.2-sol",
        key: "test-chatgpt-key",
      },
      {
        // aimock refuses reasoning it did not issue only when asked to be strict.
        fetch: (url, init) => {
          const headers = new Headers(init?.headers);
          headers.set("x-aimock-strict", "true");
          return fetch(url, { ...init, headers });
        },
      },
    );
    const complete = (turns: Turn[]) =>
      inference.complete(
        {
          source: { sourceId: "default", model: "gpt-6.2-sol" },
          turns,
          tools: [WEATHER_TOOL],
          options: { effort: "medium" },
        },
        makeContext(),
        new AbortController().signal,
      );
    mock.onMessage("first", { reasoning: "plan", content: "Done" });
    mock.onMessage("second", { content: "Again" });

    const first = await complete(userTurn("first"));
    if (!first.ok) throw new Error(first.error.message);
    const request = mock.getLastRequest();
    expect(request?.path).toBe("/backend-api/codex/responses");
    expect(request?.requestBody).toMatchObject({
      stream: true,
      store: false,
      include: ["reasoning.encrypted_content"],
    });

    const second = await complete([
      ...userTurn("first"),
      first.output.turn,
      ...userTurn("second"),
    ]);
    expect(second).toMatchObject({ ok: true });
    expect(mock.getLastRequest()?.requestBody).toMatchObject({
      input: [
        { role: "user" },
        { type: "reasoning", encrypted_content: expect.any(String) },
        { role: "assistant" },
        { role: "user" },
      ],
    });
  });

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

  test("a media error after an emitted stream delta does not retry or mix answers", async () => {
    const blobs = createBlobsMemory();
    const image = await putInto(blobs, "aimock-run")(
      Buffer.from("an image"),
      "image/png",
    );
    const deltas: InferenceDelta[] = [];
    let calls = 0;
    const sse = [
      `event: response.output_text.delta\ndata: ${JSON.stringify({ type: "response.output_text.delta", delta: "Partial " })}\n\n`,
      `event: response.failed\ndata: ${JSON.stringify({ type: "response.failed", response: { status: "failed", error: { code: "unsupported_image_media_type", message: "unsupported image format" } } })}\n\n`,
    ].join("");
    const responsesCase = ADAPTER_CASES[1];
    if (!responsesCase) throw new Error("responses adapter case missing");
    const inference = createModelInference(responsesCase.makeModel(serverUrl), {
      onDelta: (delta) => deltas.push(delta),
      fetch: async () => {
        calls += 1;
        return new Response(sse, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        });
      },
    });

    const result = await inference.complete(
      {
        source: { sourceId: "default" },
        turns: [
          {
            role: "user",
            content: [
              { type: "text", text: "Use this" },
              { type: "image", source: { kind: "blob", ...image } },
            ],
            at: "2026-01-01T00:00:00.000Z",
          },
        ],
        tools: [],
      },
      { ...makeContext(), bytes: bytesReader(blobs, "aimock-run") },
      new AbortController().signal,
    );

    expect(result).toMatchObject({
      ok: false,
      error: { code: "invalid-request" },
    });
    expect(calls).toBe(1);
    expect(deltas).toEqual([{ type: "text", text: "Partial " }]);
  });

  test("concurrent complete() calls on one inference isolate delta counts for media retries", async () => {
    const blobs = createBlobsMemory();
    const image = await putInto(blobs, "aimock-run")(
      Buffer.from("an image"),
      "image/png",
    );
    const imageData = btoa("an image");
    let releaseRetry!: () => void;
    const waitForRetry = new Promise<void>((resolve) => {
      releaseRetry = resolve;
    });
    let sawStreamDelta!: () => void;
    const streamStarted = new Promise<void>((resolve) => {
      sawStreamDelta = resolve;
    });
    const deltas: InferenceDelta[] = [];
    const responsesCase = ADAPTER_CASES[1];
    if (!responsesCase) throw new Error("responses adapter case missing");
    const inference = createModelInference(responsesCase.makeModel(serverUrl), {
      onDelta: (delta) => {
        deltas.push(delta);
        sawStreamDelta();
      },
      fetch: async (url, init) => {
        const body = await new Response(init?.body).text();
        if (body.includes(imageData)) {
          await streamStarted;
          return new Response("model does not support vision", { status: 400 });
        }
        if (body.includes("retry-target")) {
          releaseRetry();
          return fetch(url, init);
        }
        const upstream = await fetch(url, init);
        const raw = await upstream.text();
        const deltaBoundary = raw.indexOf("\n\n", raw.indexOf(".delta"));
        if (deltaBoundary === -1)
          throw new Error(`Expected SSE delta event in response: ${raw}`);
        const cut = deltaBoundary + 2;
        return new Response(
          new ReadableStream({
            async start(controller) {
              const encoder = new TextEncoder();
              controller.enqueue(encoder.encode(raw.slice(0, cut)));
              await waitForRetry;
              controller.enqueue(encoder.encode(raw.slice(cut)));
              controller.close();
            },
          }),
          { status: upstream.status, headers: upstream.headers },
        );
      },
    });

    mock.onMessage(
      "concurrent-stream",
      { content: "Streamed." },
      { chunkSize: 4 },
    );
    mock.onMessage("retry-target", { content: "Retried." });

    const context = {
      ...makeContext(),
      bytes: bytesReader(blobs, "aimock-run"),
    };
    const [streamResult, mediaResult] = await Promise.all([
      inference.complete(
        {
          source: { sourceId: "default" },
          turns: userTurn("concurrent-stream"),
          tools: [],
        },
        context,
        new AbortController().signal,
      ),
      inference.complete(
        {
          source: { sourceId: "default" },
          turns: [
            {
              role: "user",
              content: [
                { type: "text", text: "retry-target" },
                { type: "image", source: { kind: "blob", ...image } },
              ],
              at: "2026-01-01T00:00:00.000Z",
            },
          ],
          tools: [],
        },
        context,
        new AbortController().signal,
      ),
    ]);

    expect(streamResult.ok).toBe(true);
    expect(mediaResult.ok).toBe(true);
    expect(deltas.length).toBeGreaterThan(0);
  });

  test("refusedByModel preserves refused media across fresh createModelInference calls and retries when switching models", async () => {
    const blobs = createBlobsMemory();
    const image = await putInto(blobs, "aimock-run")(
      Buffer.from("an image"),
      "image/png",
    );
    const imageData = btoa("an image");
    mock.onMessage("Use this", { content: "Done." });
    mock.onMessage("Still there?", { content: "Yes." });
    const refusedByModel = new Map<string, Set<string>>();
    const firstCase = ADAPTER_CASES[1];
    const secondCase = ADAPTER_CASES[0];
    if (!firstCase || !secondCase) throw new Error("adapter cases missing");
    const firstModel = {
      ...firstCase.makeModel(serverUrl),
      model: "model-text-only",
    };
    const secondModel = {
      ...secondCase.makeModel(serverUrl),
      model: "model-with-vision",
    };
    const sentByModel: { model: string; body: string }[] = [];
    const callWith = async (model: Model, turns: Turn[]) =>
      createModelInference(model, {
        refusedByModel,
        fetch: async (url, init) => {
          const body = await new Response(init?.body).text();
          sentByModel.push({ model: model.model, body });
          if (model.model === "model-text-only" && body.includes(imageData)) {
            return new Response("model does not support images", {
              status: 400,
            });
          }
          return fetch(url, init);
        },
      }).complete(
        { source: { sourceId: "default" }, turns, tools: [] },
        { ...makeContext(), bytes: bytesReader(blobs, "aimock-run") },
        new AbortController().signal,
      );

    const attached: Turn = {
      role: "user",
      content: [
        { type: "text", text: "Use this" },
        { type: "image", source: { kind: "blob", ...image } },
      ],
      at: "2026-01-01T00:00:00.000Z",
    };
    const turn1 = await callWith(firstModel, [attached]);
    if (!turn1.ok) throw new Error(turn1.error.message);
    expect(
      sentByModel.filter((e) => e.model === "model-text-only"),
    ).toHaveLength(2);

    const turn2 = await callWith(firstModel, [
      attached,
      turn1.output.turn,
      ...userTurn("Still there?"),
    ]);
    expect(turn2.ok).toBe(true);
    const firstModelRequests = sentByModel.filter(
      (e) => e.model === "model-text-only",
    );
    expect(firstModelRequests).toHaveLength(3);
    expect(firstModelRequests[2]?.body).toContain("image omitted (image/png)");

    const switched = await callWith(secondModel, [
      attached,
      turn1.output.turn,
      ...userTurn("Still there?"),
    ]);
    expect(switched.ok).toBe(true);
    const secondModelRequests = sentByModel.filter(
      (e) => e.model === "model-with-vision",
    );
    expect(secondModelRequests).toHaveLength(1);
    expect(secondModelRequests[0]?.body).toContain(imageData);
  });
});
