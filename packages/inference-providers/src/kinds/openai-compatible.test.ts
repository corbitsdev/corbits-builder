import { expect, test } from "bun:test";
import { createProvider } from "../provider.ts";
import {
  binding,
  call,
  callArguments,
  outputOf,
  replay,
  sse,
  streamed,
  textOf,
} from "../test/replay.ts";

const chunk = (
  delta: Record<string, unknown>,
  finish: string | null = null,
) => ({
  model: "local-model",
  choices: [{ index: 0, delta, finish_reason: finish }],
  usage: null,
});

// A relay that streams `role: null` after the first chunk and sends a call's id after its first
// fragment.
const toolStream = sse(
  [
    chunk({ role: "assistant", content: "On it." }),
    chunk({
      role: null,
      tool_calls: [{ index: 0, function: { arguments: '{"pa' } }],
    }),
    chunk({
      role: null,
      tool_calls: [{ index: 0, id: "call_7", function: { name: "read_file" } }],
    }),
    chunk({
      role: null,
      tool_calls: [{ index: 0, function: { arguments: 'th":"a.ts"}' } }],
    }),
    chunk({}, "tool_calls"),
    {
      model: "local-model",
      choices: [],
      usage: {
        prompt_tokens: 20,
        completion_tokens: 9,
        prompt_tokens_details: { cached_tokens: 5 },
      },
    },
  ],
  true,
);

const cutOff = sse(
  [chunk({ role: "assistant", content: "" }), chunk({}, "length")],
  true,
);
const answered = sse(
  [chunk({ role: "assistant", content: "Done." }), chunk({}, "stop")],
  true,
);

const custom = () =>
  binding("openai-compatible", {
    baseUrl: "http://127.0.0.1:9999/v1",
    model: "local-model",
  });

test("a relay's stream with null roles and a late call id becomes one tool call", async () => {
  const { fetch, sent } = replay([streamed(toolStream)]);
  const { result, deltas } = await call(createProvider(custom(), fetch));
  const output = outputOf(result);
  expect(output.turn.content).toEqual([
    { type: "text", text: "On it." },
    {
      type: "tool_call",
      id: "call_7",
      name: "read_file",
      arguments: { path: "a.ts" },
    },
  ]);
  expect(output.usage).toMatchObject({ input: 15, output: 9, cacheRead: 5 });
  expect(callArguments(deltas)).toEqual({
    call_7: { name: "read_file", json: '{"path":"a.ts"}', opened: 1 },
  });
  expect(sent[0]?.url).toBe("http://127.0.0.1:9999/v1/chat/completions");
  expect(sent[0]?.body["stream_options"]).toEqual({ include_usage: true });
  expect(sent[0]?.body).not.toHaveProperty("seed");
});

test("a cut-off reply is drawn again with another seed and a presence penalty", async () => {
  const { fetch, sent } = replay([streamed(cutOff), streamed(answered)]);
  const { result, deltas } = await call(createProvider(custom(), fetch));
  expect(outputOf(result).turn.content).toEqual([
    { type: "text", text: "Done." },
  ]);
  expect(sent).toHaveLength(2);
  expect(sent[1]?.body["presence_penalty"]).toBe(0.5);
  expect(typeof sent[1]?.body["seed"]).toBe("number");
  expect(textOf(deltas, 1)).toBe("Done.");
});

test("a keyless endpoint is sent no authorization header", async () => {
  const { fetch, sent } = replay([streamed(answered)]);
  await call(
    createProvider(
      binding("openai-compatible", { credential: { type: "none" } }),
      fetch,
    ),
  );
  expect(sent[0]?.headers.has("authorization")).toBe(false);
});
