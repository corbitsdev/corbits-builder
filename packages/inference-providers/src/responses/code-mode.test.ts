import { expect, test } from "bun:test";
import type { ToolDefinition, Turn } from "@corbits-experimental/core-protocol";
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
  userTurn,
} from "../test/replay.ts";
import { scriptCall } from "./code-mode.ts";

const AT = "2026-12-14T00:00:00.000Z";

const readArtifact: ToolDefinition = {
  name: "read_artifact",
  description: "See which project documents exist, or read one.",
  inputSchema: {
    type: "object",
    properties: {
      kind: { type: "string", description: "The document kind." },
      part: { type: "integer" },
    },
    required: ["kind"],
  },
};
const askQuestions: ToolDefinition = {
  name: "ask_questions",
  description: "Ask the person questions.",
  inputSchema: {
    type: "object",
    properties: {
      questions: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            kind: { enum: ["single", "multi"] },
          },
          required: ["id", "kind"],
        },
      },
    },
    required: ["questions"],
  },
};

function scripted(...inputs: string[]): string {
  return sse([
    ...inputs.flatMap((input, i) => [
      {
        type: "response.output_item.added",
        item: {
          type: "custom_tool_call",
          id: `ctc_${String(i)}`,
          call_id: `call_${String(i)}`,
          name: "exec",
          input: "",
        },
      },
      {
        type: "response.custom_tool_call_input.delta",
        item_id: `ctc_${String(i)}`,
        delta: input,
      },
      {
        type: "response.output_item.done",
        item: {
          type: "custom_tool_call",
          id: `ctc_${String(i)}`,
          call_id: `call_${String(i)}`,
          name: "exec",
          input,
        },
      },
    ]),
    {
      type: "response.completed",
      response: { usage: { input_tokens: 5, output_tokens: 5 } },
    },
  ]);
}

const codex = () =>
  binding("codex", {
    model: "gpt-6.1-terra",
    credential: { type: "bearer", value: "chatgpt-token" },
  });

async function run(
  stream: string,
  turns: Turn[] = [userTurn("Are you there?")],
  tools = [readArtifact, askQuestions],
) {
  const { fetch, sent } = replay([streamed(stream)]);
  const called = await call(
    createProvider(codex(), fetch),
    request({ turns, tools }),
  );
  return { ...called, body: sent[0]?.body ?? {} };
}

test("the tools are offered as one exec code tool with a typed declaration for each", async () => {
  const { body } = await run(
    scripted('await tools.read_artifact({kind: "plan"});'),
  );
  const tools = body["tools"] as Record<string, unknown>[];
  expect(tools).toHaveLength(1);
  expect(tools[0]).toMatchObject({
    type: "custom",
    name: "exec",
    format: { type: "grammar", syntax: "lark" },
  });
  const description = String(tools[0]?.["description"]);
  expect(description).toContain(
    "  read_artifact(args: {\n    // The document kind.\n    kind: string;\n    part?: number;\n  }): Promise<unknown>;",
  );
  expect(description).toContain(
    'questions: Array<{\n      id: string;\n      kind: "single" | "multi";\n    }>;',
  );
});

test("the call in a script is the turn's tool call, opened and then given its arguments whole", async () => {
  const { result, deltas } = await run(
    scripted(
      'const result = await tools.read_artifact({kind: "plan"});\ntext(result);',
      "await tools.ask_questions({questions: []});",
    ),
  );
  const output = outputOf(result);
  expect(output.turn.content).toEqual([
    {
      type: "tool_call",
      id: "call_0",
      name: "read_artifact",
      arguments: { kind: "plan" },
    },
    {
      type: "tool_call",
      id: "call_1",
      name: "ask_questions",
      arguments: { questions: [] },
    },
  ]);
  expect(output.stopReason).toBe("tool-use");
  expect(callArguments(deltas)).toEqual({
    call_0: { name: "read_artifact", json: '{"kind":"plan"}', opened: 1 },
    call_1: { name: "ask_questions", json: '{"questions":[]}', opened: 1 },
  });
});

test("a script it cannot read becomes an exec call, replayed with how to call tools", async () => {
  const { result } = await run(
    scripted("for (;;) await tools.read_artifact({});"),
  );
  const [only] = outputOf(result).turn.content;
  expect(only).toMatchObject({
    type: "tool_call",
    name: "exec",
    arguments: { script: "for (;;) await tools.read_artifact({});" },
  });

  const { body } = await run(scripted("text('x')"), [
    userTurn("go"),
    {
      role: "assistant",
      content: [
        {
          type: "tool_call",
          id: "c9",
          name: "exec",
          arguments: { script: "for (;;) {}" },
        },
      ],
      at: AT,
    },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          callId: "c9",
          content: [{ type: "text", text: "unknown tool" }],
          isError: true,
        },
      ],
      at: AT,
    },
  ]);
  const input = body["input"] as Record<string, unknown>[];
  expect(
    input.find((item) => item["type"] === "custom_tool_call"),
  ).toMatchObject({ call_id: "c9", input: "for (;;) {}" });
  expect(
    String(
      input.find((item) => item["type"] === "custom_tool_call_output")?.[
        "output"
      ],
    ),
  ).toContain("await tools.<name>({...})");
});

test("past calls are replayed as the scripts that would have made them, a failure as a failed script", async () => {
  const { body } = await run(scripted("text('x')"), [
    userTurn("read"),
    {
      role: "assistant",
      content: [
        {
          type: "tool_call",
          id: "c1",
          name: "read_artifact",
          arguments: { kind: "plan" },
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
          content: [{ type: "text", text: "no such kind" }],
          isError: true,
        },
      ],
      at: AT,
    },
  ]);
  const input = body["input"] as Record<string, unknown>[];
  expect(input.find((item) => item["type"] === "custom_tool_call")).toEqual({
    type: "custom_tool_call",
    call_id: "c1",
    name: "exec",
    input:
      'const result = await tools.read_artifact({"kind":"plan"});\ntext(result);\n',
  });
  expect(
    input.find((item) => item["type"] === "custom_tool_call_output"),
  ).toEqual({
    type: "custom_tool_call_output",
    call_id: "c1",
    output: "Script failed\nError:\nno such kind",
  });
});

test("a tool with a dotted name is offered under an identifier alias and called by its own name", async () => {
  const search: ToolDefinition = {
    name: "exa.web_search_exa",
    description: "Search the web.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
  };
  const { body, result } = await run(
    scripted('await tools.exa_web_search_exa({query: "bun"});'),
    undefined,
    [readArtifact, search],
  );
  expect(
    String((body["tools"] as Record<string, unknown>[])[0]?.["description"]),
  ).toContain("  exa_web_search_exa(args: {");
  expect(outputOf(result).turn.content).toEqual([
    {
      type: "tool_call",
      id: "call_0",
      name: "exa.web_search_exa",
      arguments: { query: "bun" },
    },
  ]);
});

test("a script is read only when it is one call to a known tool with a literal argument", () => {
  const names = new Map([
    ["read_artifact", "read_artifact"],
    ["write_file", "write_file"],
  ]);
  expect(
    scriptCall(
      '/* tools.write_file({}) */\nconst result = await tools.read_artifact({kind: "a (b); c", // note\n part: 1});\ntext(result)',
      names,
    ),
  ).toEqual({
    name: "read_artifact",
    arguments: { kind: "a (b); c", part: 1 },
  });
  expect(
    scriptCall(
      "await tools.write_file({path: 'a.ts', content: `one\n\"two\" \\`three\\``});",
      names,
    ),
  ).toEqual({
    name: "write_file",
    arguments: { path: "a.ts", content: 'one\n"two" `three`' },
  });
  expect(
    scriptCall("await tools.write_file({path: '\\u{110000}'});", names),
  ).toBeUndefined();
  const refused = [
    "await tools.delete_everything({})",
    "await tools.read_artifact({kind: x})",
    "await tools.write_file({content: `${x}`})",
    "await tools.read_artifact({}); await tools.write_file({});",
    'if (false) { await tools.write_file({path: "a"}); }',
    "for (let i = 0; i < 3; i++) await tools.read_artifact({});",
    "text(await tools.read_artifact({}))",
    "await read_artifact({})",
  ];
  for (const script of refused)
    expect(scriptCall(script, names)).toBeUndefined();
});

test("a large script is read in linear time", () => {
  const slide = "{title: 'Slide', points: [1, 2, 3], layout: {columns: 2}},\n";
  const script = `await tools.write_deck({slides: [\n${slide.repeat(8000)}]});`;
  const started = performance.now();
  expect(
    scriptCall(script, new Map([["write_deck", "write_deck"]])),
  ).toBeDefined();
  expect(performance.now() - started).toBeLessThan(500);
});
