import { expect, test } from "bun:test";
import type { LastCycleSource } from "@intx/types/runtime";
import { type } from "arktype";
import { createOpenAIResponsesAdapter } from "./openai-responses.ts";

const editFile = {
  name: "edit_file",
  description: "Edit a file",
  inputSchema: { type: "object", properties: {} },
};
const SentBody = type("string.json.parse").to({
  "input?": "unknown[]",
  tools: type({ name: "string", "strict?": "boolean" }).array(),
});

const source: LastCycleSource = {
  sourceId: "openai-default",
  provider: "openai-responses",
  model: "gpt-6.1-terra",
};

test("tools are sent non-strict so their optional fields stay optional", () => {
  const request = createOpenAIResponsesAdapter(source).buildRequest(
    [
      {
        role: "user",
        content: [{ type: "text", text: "Hello" }],
        timestamp: 0,
      },
    ],
    "gpt-6.1-terra",
    {
      tools: [
        {
          name: "read_artifact",
          description: "Read a document",
          inputSchema: {
            type: "object",
            properties: { kind: { type: "string" } },
          },
        },
      ],
    },
  );

  const body = JSON.parse(request.body) as {
    tools: { strict?: boolean }[];
    prompt_cache_key?: string;
  };
  expect(body.tools[0]?.strict).toBe(false);
  expect(typeof body.prompt_cache_key).toBe("string");
});

test("non-GPT models are not offered apply_patch", () => {
  const request = createOpenAIResponsesAdapter(source).buildRequest(
    [],
    "grok-4.7",
    { tools: [editFile] },
  );
  const body = SentBody.assert(request.body);
  expect(body.tools.map(({ name }) => name)).toEqual(["edit_file"]);
});

test("GPT models with edit_file get apply_patch and parse it back to edit_file", () => {
  const patch = {
    input: "*** Begin Patch\n*** Delete File: a.ts\n*** End Patch",
  };
  const adapter = createOpenAIResponsesAdapter(source);
  const request = adapter.buildRequest(
    [
      {
        role: "assistant",
        content: [
          {
            type: "tool_call",
            id: "call_1",
            name: "edit_file",
            arguments: patch,
          },
        ],
        timestamp: 0,
      },
    ],
    "gpt-6.1-terra",
    { tools: [editFile] },
  );
  const body = SentBody.assert(request.body);
  expect(body.tools.map(({ name, strict }) => [name, strict])).toEqual([
    ["edit_file", false],
    ["apply_patch", false],
  ]);
  expect(body.input).toContainEqual(
    expect.objectContaining({ type: "function_call", name: "apply_patch" }),
  );
  const events = adapter.parseResponse(
    JSON.stringify({
      type: "response.output_item.added",
      sequence_number: 1,
      output_index: 0,
      item: {
        type: "function_call",
        id: "fc_1",
        call_id: "call_2",
        name: "apply_patch",
        arguments: "",
      },
    }),
  );
  expect(events).toContainEqual(
    expect.objectContaining({
      type: "inference.tool_call.start",
      data: expect.objectContaining({ callId: "call_2", name: "edit_file" }),
    }),
  );
});
