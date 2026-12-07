import { expect, test } from "bun:test";
import { CODEX_RESPONSES_PATH } from "@corbits/codex-provider";
import type { LastCycleSource } from "@intx/types/runtime";
import { createCodexResponsesAdapter } from "./codex-adapter.ts";
import { createOpenAIResponsesAdapter } from "./openai-responses.ts";

const codexSource: LastCycleSource = {
  sourceId: "codex-default",
  provider: "codex",
  model: "gpt-6.1-sol",
};

const openaiSource: LastCycleSource = {
  sourceId: "openai-default",
  provider: "openai",
  model: "gpt-6.2-astra",
};

test("enables parallel tool calls and repairs missing Codex Content-Type headers", async () => {
  const adapter = createCodexResponsesAdapter(codexSource, {
    productName: "Corbits Builder",
    environmentTagName: "builder_environment",
  });

  const request = adapter.buildRequest(
    [
      {
        role: "user",
        content: [{ type: "text", text: "Hello" }],
        timestamp: 0,
      },
    ],
    "gpt-6.1-sol",
    {
      effort: "max",
      tools: [
        {
          name: "read_file",
          description: "Read a file",
          inputSchema: { type: "object", properties: {} },
        },
      ],
    },
  );

  const body = JSON.parse(request.body) as {
    prompt_cache_key?: string;
    [key: string]: unknown;
  };
  expect(body["parallel_tool_calls"]).toBe(true);
  expect(body["store"]).toBe(false);
  expect(body["reasoning"]).toEqual({ effort: "max" });
  expect(typeof body.prompt_cache_key).toBe("string");
  expect(request.headers["session_id"]).toBe(body.prompt_cache_key);

  // A real server rather than a fetch stub: another test file may import the adapter first, and the repair then
  // wraps whatever fetch existed at that moment.
  using server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response(null, { status: 200 }),
  });
  const response = await globalThis.fetch(
    new URL(`backend-api${CODEX_RESPONSES_PATH}`, server.url),
    { headers: request.headers },
  );
  expect(response.headers.get("content-type")).toBe("text/event-stream");
});

test("restores native input_image tool outputs for both Codex and OpenAI Responses adapters", () => {
  const turns = [
    {
      role: "user" as const,
      content: [{ type: "text" as const, text: "Inspect the preview" }],
      timestamp: 0,
    },
    {
      role: "assistant" as const,
      content: [
        {
          type: "tool_call" as const,
          id: "call_preview_1",
          name: "check_design",
          arguments: {},
        },
      ],
      timestamp: 1,
    },
    {
      role: "user" as const,
      content: [
        {
          type: "tool_result" as const,
          callId: "call_preview_1",
          content: [
            { type: "text" as const, text: "Desktop preview (1280px):" },
            {
              type: "image" as const,
              source: {
                kind: "base64" as const,
                mimeType: "image/png" as const,
                data: "iVBORw0KGgo=",
              },
            },
          ],
        },
      ],
      timestamp: 2,
    },
  ];
  const quirks = {
    productName: "Corbits Builder",
    environmentTagName: "builder_environment",
  };
  const cases = [
    {
      adapter: createCodexResponsesAdapter(codexSource, quirks),
      model: codexSource.model,
    },
    {
      adapter: createOpenAIResponsesAdapter(openaiSource, {}),
      model: openaiSource.model,
    },
  ];
  for (const { adapter, model } of cases) {
    const request = adapter.buildRequest(turns, model, {});
    const body = JSON.parse(request.body) as {
      input?: Array<{ type?: string; call_id?: string; output?: unknown }>;
    };
    const item = body.input?.find(
      (entry) =>
        entry.type === "function_call_output" &&
        entry.call_id === "call_preview_1",
    );
    expect(item?.output).toEqual([
      { type: "input_text", text: "Desktop preview (1280px):" },
      { type: "input_image", image_url: "data:image/png;base64,iVBORw0KGgo=" },
    ]);
  }
});
