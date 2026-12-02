import { expect, test } from "bun:test";
import type { LastCycleSource } from "@intx/types/runtime";
import { createOpenAIResponsesAdapter } from "./openai-responses.ts";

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

test("derives a stable prompt_cache_key per run and distinct keys across runs", () => {
  const adapter = createOpenAIResponsesAdapter(source);
  const firstTurn = {
    role: "user" as const,
    content: [{ type: "text" as const, text: "Hello" }],
    timestamp: 100,
  };

  const turn1 = adapter.buildRequest([firstTurn], "gpt-6.1-terra", {});
  const turn2 = adapter.buildRequest(
    [
      firstTurn,
      {
        role: "assistant",
        content: [{ type: "text", text: "Hi" }],
        timestamp: 200,
      },
    ],
    "gpt-6.1-terra",
    {},
  );
  const otherRun = adapter.buildRequest(
    [{ ...firstTurn, timestamp: 300 }],
    "gpt-6.1-terra",
    {},
  );
  const emptyRun = adapter.buildRequest([], "gpt-6.1-terra", {});

  const body1 = JSON.parse(turn1.body) as Record<string, unknown>;
  const body2 = JSON.parse(turn2.body) as Record<string, unknown>;
  const bodyOther = JSON.parse(otherRun.body) as Record<string, unknown>;
  const bodyEmpty = JSON.parse(emptyRun.body) as Record<string, unknown>;

  expect(body1["prompt_cache_key"]).toBe(body2["prompt_cache_key"]);
  expect(bodyOther["prompt_cache_key"]).not.toBe(body1["prompt_cache_key"]);
  expect(bodyEmpty["prompt_cache_key"]).toBeUndefined();
});
