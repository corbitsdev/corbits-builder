import { expect, test } from "bun:test";
import { createProvider } from "../../provider.ts";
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
} from "../../test/replay.ts";

const AT = "2026-12-14T00:00:00.000Z";

const recorded = sse([
  {
    candidates: [
      {
        content: {
          role: "model",
          parts: [{ text: "Plan the read.", thought: true }],
        },
      },
    ],
    modelVersion: "gemini-3.8-flash",
  },
  {
    candidates: [{ content: { role: "model", parts: [{ text: "Reading " }] } }],
  },
  {
    candidates: [{ content: { role: "model", parts: [{ text: "it now." }] } }],
  },
  {
    candidates: [
      {
        content: {
          role: "model",
          parts: [
            {
              functionCall: { name: "read_file", args: { path: "a.ts" } },
              thoughtSignature: "sig-g",
            },
          ],
        },
        finishReason: "STOP",
      },
    ],
    usageMetadata: {
      promptTokenCount: 30,
      cachedContentTokenCount: 10,
      candidatesTokenCount: 8,
      thoughtsTokenCount: 4,
    },
  },
]);

test("a recorded stream becomes the turn, with the call whole and its signature kept", async () => {
  const { fetch, sent } = replay([streamed(recorded)]);
  const provider = createProvider(
    binding("google-genai", { model: "gemini-3.8-flash" }),
    fetch,
  );
  const { result, deltas } = await call(provider);
  const output = outputOf(result);
  const [thinking, text, toolCall] = output.turn.content;
  expect(thinking).toEqual({ type: "thinking", thinking: "Plan the read." });
  expect(text).toEqual({ type: "text", text: "Reading it now." });
  expect(toolCall).toMatchObject({
    type: "tool_call",
    name: "read_file",
    arguments: { path: "a.ts" },
    signature: "sig-g",
  });
  expect(output.stopReason).toBe("tool-use");
  expect(output.usage).toEqual({
    input: 20,
    output: 12,
    cacheRead: 10,
    cacheWrite: 0,
    thinking: 4,
  });
  expect(textOf(deltas)).toBe("Reading it now.");
  const id = toolCall?.type === "tool_call" ? toolCall.id : "";
  expect(callArguments(deltas)).toEqual({
    [id]: { name: "read_file", json: '{"path":"a.ts"}', opened: 1 },
  });
  expect(sent[0]?.url).toBe(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse",
  );
  expect(sent[0]?.headers.get("x-goog-api-key")).toBe("sk-test-secret");
});

test("the body names each function a result answers and carries signatures back", async () => {
  const { fetch, sent } = replay([streamed(recorded)]);
  const provider = createProvider(
    binding("google-genai", {
      model: "gemini-3.8-flash",
      limits: { contextTokens: 1_048_576, maxOutputTokens: 8000 },
      effort: "max",
    }),
    fetch,
  );
  await call(
    provider,
    request({
      turns: [
        userTurn("Read a.ts"),
        {
          role: "assistant",
          content: [
            {
              type: "tool_call",
              id: "c1",
              name: "read_file",
              arguments: { path: "a.ts" },
              signature: "sig-g",
            },
          ],
          at: AT,
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              callId: "c1",
              content: [{ type: "text", text: "export {}" }],
            },
          ],
          at: AT,
        },
      ],
      tools: [
        {
          name: "read_file",
          description: "Read a file.",
          inputSchema: {
            type: "object",
            properties: { path: { type: "string" } },
          },
        },
      ],
      options: { systemPrompt: "You build apps." },
    }),
  );
  const body = sent[0]?.body ?? {};
  expect(body["systemInstruction"]).toEqual({
    parts: [{ text: "You build apps." }],
  });
  expect(body["contents"]).toEqual([
    { role: "user", parts: [{ text: "Read a.ts" }] },
    {
      role: "model",
      parts: [
        {
          functionCall: { name: "read_file", args: { path: "a.ts" } },
          thoughtSignature: "sig-g",
        },
      ],
    },
    {
      role: "user",
      parts: [
        {
          functionResponse: {
            name: "read_file",
            response: { result: "export {}" },
          },
        },
      ],
    },
  ]);
  expect(body["generationConfig"]).toEqual({
    maxOutputTokens: 8000,
    thinkingConfig: { thinkingLevel: "high", includeThoughts: true },
  });
  expect(body["tools"]).toEqual([
    {
      functionDeclarations: [
        {
          name: "read_file",
          description: "Read a file.",
          parametersJsonSchema: {
            type: "object",
            properties: { path: { type: "string" } },
          },
        },
      ],
    },
  ]);
});

test("a reply stopped at the output cap says so", async () => {
  const stream = sse([
    {
      candidates: [
        {
          content: { parts: [{ text: "Partial answer" }] },
          finishReason: "MAX_TOKENS",
        },
      ],
    },
  ]);
  const { fetch } = replay([streamed(stream)]);
  const { result } = await call(createProvider(binding("google-genai"), fetch));
  expect(outputOf(result).stopReason).toBe("max-tokens");
});

test("the results of parallel calls go back in one content, responses first", async () => {
  const { fetch, sent } = replay([streamed(recorded)]);
  const provider = createProvider(
    binding("google-genai", { model: "gemini-3.8-flash" }),
    fetch,
  );
  const result = (callId: string, text: string) => ({
    role: "user" as const,
    content: [
      {
        type: "tool_result" as const,
        callId,
        content: [{ type: "text" as const, text }],
      },
    ],
    at: AT,
  });
  await call(
    provider,
    request({
      turns: [
        userTurn("Read both"),
        {
          role: "assistant",
          content: [
            {
              type: "tool_call",
              id: "c1",
              name: "read_file",
              arguments: { path: "a.ts" },
            },
            {
              type: "tool_call",
              id: "c2",
              name: "read_file",
              arguments: { path: "b.ts" },
            },
          ],
          at: AT,
        },
        result("c1", "a"),
        userTurn("Then summarise"),
        result("c2", "b"),
      ],
    }),
  );
  const contents = sent[0]?.body["contents"] as unknown[];
  expect(contents).toHaveLength(3);
  expect(contents[2]).toEqual({
    role: "user",
    parts: [
      { functionResponse: { name: "read_file", response: { result: "a" } } },
      { functionResponse: { name: "read_file", response: { result: "b" } } },
      { text: "Then summarise" },
    ],
  });
});
