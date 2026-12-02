import { expect, test } from "bun:test";
import {
  CODEX_RESPONSES_PATH,
  CODEX_SESSION_ID_OPTION,
} from "@corbits/codex-provider";
import type { LastCycleSource } from "@intx/types/runtime";
import { createCodexResponsesAdapter } from "./codex-adapter.ts";

const codexSource: LastCycleSource = {
  sourceId: "codex-default",
  provider: "codex",
  model: "gpt-6.1-sol",
};

const codexQuirks = {
  productName: "Corbits Builder",
  environmentTagName: "builder_environment",
};

test("enables parallel tool calls and repairs missing Codex Content-Type headers", async () => {
  const adapter = createCodexResponsesAdapter(codexSource, codexQuirks);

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

test("derives a stable prompt_cache_key and session_id per run and preserves explicit overrides", () => {
  const adapter = createCodexResponsesAdapter(codexSource, codexQuirks);
  const firstTurn = {
    role: "user" as const,
    content: [{ type: "text" as const, text: "Build an app" }],
    timestamp: 1_700_000_000_000,
  };

  const turn1 = adapter.buildRequest([firstTurn], "gpt-6.1-sol", {});
  const turn2 = adapter.buildRequest(
    [
      firstTurn,
      {
        role: "assistant",
        content: [{ type: "text", text: "Working on it." }],
        timestamp: 1_700_000_001_000,
      },
      {
        role: "user",
        content: [{ type: "text", text: "Continue" }],
        timestamp: 1_700_000_002_000,
      },
    ],
    "gpt-6.1-sol",
    {},
  );
  const otherRun = adapter.buildRequest(
    [{ ...firstTurn, timestamp: 1_700_000_099_000 }],
    "gpt-6.1-sol",
    {},
  );
  const emptyRun = adapter.buildRequest([], "gpt-6.1-sol", {});
  const explicitRun = adapter.buildRequest([firstTurn], "gpt-6.1-sol", {
    providerOptions: { [CODEX_SESSION_ID_OPTION]: "explicit-session-1" },
  });

  const body1 = JSON.parse(turn1.body) as { prompt_cache_key?: string };
  const body2 = JSON.parse(turn2.body) as { prompt_cache_key?: string };
  const bodyOther = JSON.parse(otherRun.body) as { prompt_cache_key?: string };
  const bodyEmpty = JSON.parse(emptyRun.body) as { prompt_cache_key?: string };
  const bodyExplicit = JSON.parse(explicitRun.body) as {
    prompt_cache_key?: string;
  };

  expect(body1.prompt_cache_key).toBe(body2.prompt_cache_key);
  expect(turn1.headers["session_id"]).toBe(body1.prompt_cache_key);
  expect(turn2.headers["session_id"]).toBe(body2.prompt_cache_key);
  expect(bodyOther.prompt_cache_key).not.toBe(body1.prompt_cache_key);
  expect(otherRun.headers["session_id"]).toBe(bodyOther.prompt_cache_key);
  expect(typeof bodyEmpty.prompt_cache_key).toBe("string");
  expect(emptyRun.headers["session_id"]).toBe(bodyEmpty.prompt_cache_key);
  expect(bodyExplicit.prompt_cache_key).toBe("explicit-session-1");
  expect(explicitRun.headers["session_id"]).toBe("explicit-session-1");
});
