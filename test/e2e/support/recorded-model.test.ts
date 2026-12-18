import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  classifyRole,
  formatOpenAISseResponse,
  loadScenarioBundle,
  startRecordedModelServer,
  type RecordedExchange,
} from "./recorded-model.ts";

const writer = (exchanges: RecordedExchange[]) =>
  startRecordedModelServer([{ runKey: "writer-1", role: "writer", exchanges }]);

describe("recorded-model server", () => {
  test("reads the committed pipeline fixture's runs and their turns", async () => {
    const runs = await loadScenarioBundle(
      join(import.meta.dir, "..", "..", "fixtures", "pipeline"),
    );
    expect(runs.map((run) => run.runKey)).toEqual([
      "writer-4",
      "designer-1",
      "writer-5",
      "coder-1",
    ]);
    for (const run of runs) expect(run.exchanges.length).toBeGreaterThan(0);
  });

  test("serves recorded SSE turns and substitutes bound values from tool results", async () => {
    const server = writer([
      {
        responseSse: formatOpenAISseResponse({
          toolCalls: [
            {
              id: "call_1",
              name: "write_artifact",
              arguments: {
                kind: "constraints",
                title: "Constraints: Animated Weather App",
                content: "# Constraints",
              },
            },
          ],
        }),
        expect: {
          lastMessageRole: "user",
          userTextContains: "Write the constraints",
          requiredTools: ["write_artifact", "read_skill"],
          toolResults: [],
        },
      },
      {
        responseSse: formatOpenAISseResponse({
          text: "Filed version {{bind:constraints.version}} ({{bind:constraints.artifactId}}).",
        }),
        expect: {
          lastMessageRole: "tool",
          requiredTools: ["write_artifact", "read_skill"],
          toolResults: [
            {
              callId: "call_1",
              toolName: "write_artifact",
              isError: false,
              keys: ["artifactId", "version", "sha256"],
              bind: {
                "constraints.artifactId": "artifactId",
                "constraints.version": "version",
              },
            },
          ],
        },
      },
    ]);
    try {
      const tools = [
        { type: "function", function: { name: "write_artifact" } },
        { type: "function", function: { name: "read_skill" } },
      ];
      const first = await fetch(`${server.url}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: "recorded-replay",
          messages: [{ role: "user", content: "Write the constraints" }],
          tools,
        }),
      });
      expect(first.status).toBe(200);
      const firstSse = await first.text();
      expect(firstSse).toContain("write_artifact");

      const second = await fetch(`${server.url}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: "recorded-replay",
          messages: [
            { role: "user", content: "Write the constraints" },
            {
              role: "assistant",
              tool_calls: [
                {
                  id: "call_1",
                  function: { name: "write_artifact", arguments: "{}" },
                },
              ],
            },
            {
              role: "tool",
              tool_call_id: "call_1",
              content: JSON.stringify({
                artifactId: "art_live_123",
                version: 1,
                sha256: "abc",
              }),
            },
          ],
          tools,
        }),
      });
      expect(second.status).toBe(200);
      const secondSse = await second.text();
      expect(secondSse).toContain("Filed version 1 (art_live_123).");

      server.assertClean();
    } finally {
      await server.stop();
    }
  });

  test("fails immediately with the run and exchange on divergence", async () => {
    const server = writer([
      {
        responseSse: formatOpenAISseResponse({ text: "done" }),
        expect: {
          lastMessageRole: "tool",
          requiredTools: ["write_artifact"],
          toolResults: [
            {
              callId: "call_1",
              toolName: "write_artifact",
              isError: false,
              keys: ["artifactId", "version"],
            },
          ],
        },
      },
    ]);
    try {
      const res = await fetch(`${server.url}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: "recorded-replay",
          messages: [
            {
              role: "tool",
              tool_call_id: "call_1",
              content: "<error>\nrefused\n</error>",
            },
          ],
          tools: [{ type: "function", function: { name: "write_artifact" } }],
        }),
      });
      expect(res.status).toBe(500);
      expect(() => server.assertClean()).toThrow(/run: writer-1/);
      expect(() => server.assertClean()).toThrow(/exchange: 0/);
    } finally {
      await server.stop();
    }
  });

  test("classifies presenter and other agent roles from offered tools", () => {
    const baseReq = {
      model: "recorded-replay",
      messages: [{ role: "user", content: "Build the deck" }],
    };
    expect(
      classifyRole(
        baseReq,
        new Set(["write_deck", "check_deck", "file_package"]),
      ),
    ).toBe("presenter");
    expect(classifyRole(baseReq, new Set(["file_package"]))).toBe("presenter");
    expect(
      classifyRole(baseReq, new Set(["execute", "question", "runs"])),
    ).toBe("coordinator");
    expect(classifyRole(baseReq, new Set(["check_design"]))).toBe("designer");
    expect(
      classifyRole(baseReq, new Set(["app_status", "install_packages"])),
    ).toBe("coder");
    expect(
      classifyRole(baseReq, new Set(["write_artifact", "read_skill"])),
    ).toBe("writer");
    expect(
      classifyRole(
        {
          model: "recorded-replay",
          messages: [
            { role: "system", content: "You are a document reviewer." },
            { role: "user", content: "Review this." },
          ],
        },
        new Set(["mail_reply"]),
      ),
    ).toBe("reviewer");
  });
});
