import { describe, expect, test } from "bun:test";
import { type } from "arktype";
import { runCall } from "./host.ts";
import { LookCall, stepArgs } from "./look.ts";
import type { HostTool } from "./tools.ts";

describe("LookCall interactive steps", () => {
  test("accepts click, fill, press, and wait steps and maps them to agent-browser args", () => {
    const parsed = LookCall({
      url: "http://127.0.0.1:5173/",
      steps: [
        { action: "click", selector: "button[data-tab='settings']" },
        { action: "fill", selector: "input[name='email']", value: "ada@example.com" },
        { action: "press", value: "Enter" },
        { action: "wait", selector: ".toast-success" },
        { action: "wait", ms: 400 },
      ],
    });

    expect(parsed instanceof type.errors).toBe(false);
    if (parsed instanceof type.errors) return;
    expect(parsed.steps).toHaveLength(5);
    expect(parsed.steps?.map(stepArgs)).toEqual([
      ["click", "button[data-tab='settings']"],
      ["fill", "input[name='email']", "ada@example.com"],
      ["press", "Enter"],
      ["wait", ".toast-success"],
      ["wait", "400"],
    ]);
  });

  test("rejects invalid actions and malformed step payloads", () => {
    const invalidAction = LookCall({
      url: "http://127.0.0.1:5173/",
      steps: [{ action: "hover", selector: "#menu" }],
    });
    expect(invalidAction instanceof type.errors).toBe(true);

    const missingClickSelector = LookCall({
      url: "http://127.0.0.1:5173/",
      steps: [{ action: "click" }],
    });
    expect(missingClickSelector instanceof type.errors).toBe(true);

    const missingFillValue = LookCall({
      url: "http://127.0.0.1:5173/",
      steps: [{ action: "fill", selector: "#email" }],
    });
    expect(missingFillValue instanceof type.errors).toBe(true);

    const missingPressValue = LookCall({
      url: "http://127.0.0.1:5173/",
      steps: [{ action: "press" }],
    });
    expect(missingPressValue instanceof type.errors).toBe(true);

    const emptyWait = LookCall({
      url: "http://127.0.0.1:5173/",
      steps: [{ action: "wait" }],
    });
    expect(emptyWait instanceof type.errors).toBe(true);

    const excessiveWait = LookCall({
      url: "http://127.0.0.1:5173/",
      steps: [{ action: "wait", ms: 90_000 }],
    });
    expect(excessiveWait instanceof type.errors).toBe(true);
  });
});

describe("isolation host CLI error steering", () => {
  const sampleTools: HostTool[] = [
    {
      name: "plan",
      description: "Shows and changes the plan.",
      inputSchema: {
        type: "object",
        properties: {
          operation: { enum: ["show", "add", "set", "remove", "skip"] },
          stepIds: { type: "array", items: { type: "string" } },
          steps: { type: "array", items: { type: "object" } },
          why: { type: "string" },
        },
        required: ["operation"],
      },
      run: async () => ({ content: "ok" }),
    },
    {
      name: "agents",
      description: "Starts and steers agents.",
      inputSchema: { type: "object", properties: { operation: { enum: ["list", "start"] } } },
      run: async () => ({ content: "ok" }),
    },
    {
      name: "discover",
      description: "Finds plugin actions and skills.",
      inputSchema: { type: "object", properties: { query: { type: "string" } } },
      run: async () => ({ content: "ok" }),
    },
  ];

  test("gives copy-pasteable JSON array example when --stepIds receives a comma-separated string", async () => {
    const result = await runCall(sampleTools, {
      plugin: "builder",
      argv: ["plan", "skip", "--stepIds", "s-1,s-2", "--why", "skip design"],
      stdin: "",
      cwd: "/tmp",
    });

    expect(result.code).toBe(2);
    expect(result.err).toBe(`stepIds must be a JSON array, for example: --stepIds '["s-1","s-2"]'`);
  });

  test("lists closest valid commands for unknown subcommand like builder status", async () => {
    const result = await runCall(sampleTools, {
      plugin: "builder",
      argv: ["status"],
      stdin: "",
      cwd: "/tmp",
    });

    expect(result.code).toBe(127);
    expect(result.err).toContain('builder has no command "status".');
    expect(result.err).toContain("builder plan show");
    expect(result.err).toContain("builder agents list");
    expect(result.err).toContain("builder discover");
  });

  test("fuzzy-matches typos like builder discovr to builder discover", async () => {
    const result = await runCall(sampleTools, {
      plugin: "builder",
      argv: ["discovr"],
      stdin: "",
      cwd: "/tmp",
    });

    expect(result.code).toBe(127);
    expect(result.err).toContain("builder discover");
  });
});
