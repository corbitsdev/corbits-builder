import { expect, test } from "bun:test";
import { createProvider } from "../provider.ts";
import {
  BLOB,
  binding,
  call,
  callArguments,
  context,
  outputOf,
  replay,
  request,
  sse,
  streamed,
  textOf,
} from "../test/replay.ts";

const recorded = sse([
  {
    type: "message_start",
    message: {
      model: "claude-sonnet-5-5",
      usage: { input_tokens: 12, output_tokens: 1 },
    },
  },
  {
    type: "content_block_start",
    index: 0,
    content_block: { type: "thinking", thinking: "" },
  },
  {
    type: "content_block_delta",
    index: 0,
    delta: { type: "thinking_delta", thinking: "Look first." },
  },
  {
    type: "content_block_delta",
    index: 0,
    delta: { type: "signature_delta", signature: "sig-1" },
  },
  { type: "content_block_stop", index: 0 },
  {
    type: "content_block_start",
    index: 1,
    content_block: { type: "text", text: "" },
  },
  {
    type: "content_block_delta",
    index: 1,
    delta: { type: "text_delta", text: "Reading " },
  },
  {
    type: "content_block_delta",
    index: 1,
    delta: { type: "text_delta", text: "the file." },
  },
  { type: "content_block_stop", index: 1 },
  {
    type: "content_block_start",
    index: 2,
    content_block: {
      type: "tool_use",
      id: "toolu_1",
      name: "read_file",
      input: {},
    },
  },
  {
    type: "content_block_delta",
    index: 2,
    delta: { type: "input_json_delta", partial_json: "" },
  },
  {
    type: "content_block_delta",
    index: 2,
    delta: { type: "input_json_delta", partial_json: '{"path":' },
  },
  {
    type: "content_block_delta",
    index: 2,
    delta: { type: "input_json_delta", partial_json: '"a.ts"}' },
  },
  { type: "content_block_stop", index: 2 },
  {
    type: "message_delta",
    delta: { stop_reason: "tool_use" },
    usage: { input_tokens: 12, output_tokens: 40, cache_read_input_tokens: 3 },
  },
  { type: "message_stop" },
]);

test("a recorded stream becomes the turn, its usage and the source that served it", async () => {
  const { fetch, sent } = replay([streamed(recorded)]);
  const provider = createProvider(
    binding("anthropic", { model: "claude-sonnet-5-5" }),
    fetch,
  );
  const { result, deltas } = await call(provider);
  const output = outputOf(result);
  expect(output.served).toEqual({
    sourceId: "role/coder",
    model: "claude-sonnet-5-5",
  });
  expect(output.stopReason).toBe("tool-use");
  expect(output.usage).toMatchObject({ input: 12, output: 40, cacheRead: 3 });
  expect(output.turn.content).toEqual([
    { type: "thinking", thinking: "Look first.", signature: "sig-1" },
    { type: "text", text: "Reading the file." },
    {
      type: "tool_call",
      id: "toolu_1",
      name: "read_file",
      arguments: { path: "a.ts" },
    },
  ]);
  expect(textOf(deltas)).toBe("Reading the file.");
  expect(callArguments(deltas)).toEqual({
    toolu_1: { name: "read_file", json: '{"path":"a.ts"}', opened: 1 },
  });
  expect(sent[0]?.headers.get("x-api-key")).toBe("sk-test-secret");
  expect(sent[0]?.body["model"]).toBe("claude-sonnet-5-5");
  expect(sent[0]?.body["max_tokens"]).toBe(4000);
});

test("a text attachment goes as a plain-text document and a PDF as base64", async () => {
  const { fetch, sent } = replay([streamed(recorded)]);
  const provider = createProvider(binding("anthropic"), fetch);
  const pdf = "b-pdf0123456789abc";
  await call(
    provider,
    request({
      turns: [
        {
          role: "user",
          content: [
            {
              type: "document",
              source: {
                kind: "blob",
                blob: BLOB,
                mediaType: "text/markdown",
                size: 7,
              },
            },
            {
              type: "document",
              source: {
                kind: "blob",
                blob: pdf,
                mediaType: "application/pdf",
                size: 4,
              },
            },
            { type: "text", text: "Summarise these." },
          ],
          at: "2026-12-14T00:00:00.000Z",
        },
      ],
    }),
    context({ [BLOB]: "# Notes", [pdf]: "%PDF" }),
  );
  const messages = sent[0]?.body["messages"] as {
    content: Record<string, unknown>[];
  }[];
  const [markdown, document] = messages[0]?.content ?? [];
  expect(markdown?.["source"]).toEqual({
    type: "text",
    media_type: "text/plain",
    data: "# Notes",
  });
  expect(document?.["source"]).toEqual({
    type: "base64",
    media_type: "application/pdf",
    data: Buffer.from("%PDF").toString("base64"),
  });
});

test("a bearer credential is sent as an authorization header, never as an API key", async () => {
  const { fetch, sent } = replay([streamed(recorded)]);
  const provider = createProvider(
    binding("anthropic", {
      credential: { type: "bearer", value: "oauth-token" },
    }),
    fetch,
  );
  await call(provider);
  expect(sent[0]?.headers.get("authorization")).toBe("Bearer oauth-token");
  expect(sent[0]?.headers.has("x-api-key")).toBe(false);
});
