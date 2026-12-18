import { describe, expect, test } from "bun:test";
import { callTool } from "@corbits-experimental/core-adapter-inference-scripted";
import {
  textOf,
  type ContentBlock,
  type Turn,
} from "@corbits-experimental/core-protocol";
import { defineTool, type ToolContext } from "@corbits-builder/plugin/tools";
import { type } from "arktype";
import { compactionReason } from "./internal/compaction-policy.ts";
import { compactedResultKey } from "@corbits-builder/schemas/saved-result";
import { trimTurns } from "./internal/history.ts";
import {
  agentDirector,
  directorRef,
  resumeHistory,
  type AgentDirectorSpec,
  type BoundModel,
  type CompactionBudget,
} from "./index.ts";
import { runScripted } from "./testing.ts";

const BUDGET: CompactionBudget = {
  keepTurns: 2,
  maxToolResultChars: 100,
  resumeTurns: 6,
  minColdTokens: 15_000,
};
const AT = "2026-12-14T10:00:00.000Z";
const LONG = "x".repeat(800);

const user = (text: string, at = AT): Turn => ({
  role: "user",
  content: [{ type: "text", text }],
  at,
});
const assistant = (...content: ContentBlock[]): Turn => ({
  role: "assistant",
  content,
  at: AT,
});
const call = (
  id: string,
  name: string,
  args: Record<string, unknown> = {},
): ContentBlock => ({ type: "tool_call", id, name, arguments: args });
const result = (
  callId: string,
  text: string,
  extra: { detail?: unknown; isError?: true; at?: string } = {},
): Turn => {
  const { at = AT, ...rest } = extra;
  return {
    role: "user",
    content: [
      {
        type: "tool_result",
        callId,
        content: [{ type: "text", text }],
        ...rest,
      },
    ],
    at,
  };
};

const resultText = (
  turns: readonly Turn[],
  callId: string,
): string | undefined => {
  for (const turn of turns) {
    for (const block of turn.content) {
      if (block.type === "tool_result" && block.callId === callId) {
        return textOf(block.content);
      }
    }
  }
  return undefined;
};

describe("trimming history", () => {
  test("a long result's note names the key read_file returns it by, and its detail stays", () => {
    const at = "2026-12-14T10:00:05.000Z";
    const turns = [
      user("Build it."),
      assistant(call("c1", "run_shell", { command: "npm test" })),
      result("c1", LONG, { detail: { exit: 1 }, at }),
    ];
    const trimmed = trimTurns(turns, BUDGET);

    expect(resultText(trimmed, "c1")).toBe(
      `[800 characters of an earlier result, not kept after compaction; read_file tool-output:///${compactedResultKey(at, "c1")} returns it]`,
    );
    expect(trimmed[2]?.content[0]).toMatchObject({ detail: { exit: 1 } });
  });

  test("a later write or identical read supersedes what came before it for the same file", () => {
    const turns = [
      user("Fix it."),
      assistant(call("r1", "read_file", { path: "src/app.ts" })),
      result("r1", LONG),
      assistant(
        call("w1", "write_file", { path: "./src/app.ts", content: LONG }),
      ),
      result("w1", "written"),
      assistant(call("r2", "read_file", { path: "src/other.ts" })),
      result("r2", LONG),
      assistant(call("r3", "read_file", { path: "src/other.ts" })),
      result("r3", "short"),
    ];
    const trimmed = trimTurns(turns, { ...BUDGET, maxToolResultChars: 1_000 });

    expect(resultText(trimmed, "r1")).toBe(
      "[superseded by a later write_file of src/app.ts, not kept after compaction]",
    );
    expect(resultText(trimmed, "r2")).toBe(
      "[superseded by a later read_file of src/other.ts, not kept after compaction]",
    );
    const write = trimmed[3]?.content[0];
    expect(write).toMatchObject({
      arguments: {
        content:
          "[800 characters written; the file holds them, not kept after compaction]",
      },
    });
  });

  test("a check failure is dropped once a later check passes, keeping its verdict", () => {
    const turns = [
      user("Check it."),
      assistant(call("k1", "check_app")),
      result("k1", LONG, { detail: { checkPassed: false }, isError: true }),
      assistant(call("k2", "check_app")),
      result("k2", "passed", { detail: { checkPassed: true } }),
    ];
    const trimmed = trimTurns(turns, { ...BUDGET, maxToolResultChars: 1_000 });

    expect(resultText(trimmed, "k1")).toBe(
      "[a check failure that a later check run passed, not kept after compaction]",
    );
    expect(trimmed[2]?.content[0]).toMatchObject({
      detail: { checkPassed: false },
    });
  });

  test("an input spec stays whole, reasoning goes, and the opening turn is kept as it is", () => {
    const opening = user(LONG);
    const turns = [
      opening,
      assistant(
        { type: "thinking", thinking: "Let me read the spec." },
        call("s1", "read_file", { path: ".inputs/spec.md" }),
      ),
      result("s1", LONG),
    ];
    const trimmed = trimTurns(turns, BUDGET);

    expect(trimmed[0]).toBe(opening);
    expect(trimmed[1]?.content.map((block) => block.type)).toEqual([
      "tool_call",
    ]);
    expect(resultText(trimmed, "s1")).toBe(LONG);
  });
});

describe("resuming history", () => {
  test("keeps the newest whole tasks that fit, opening on a message, with no reasoning or long output", () => {
    const turns = [
      user("First task."),
      assistant({ type: "text", text: "First done." }),
      user("Second task."),
      assistant({ type: "thinking", thinking: "hmm" }, call("c1", "run_shell")),
      result("c1", LONG),
      assistant({ type: "text", text: "Second done." }),
      user("Third task."),
      assistant({ type: "text", text: "Third done." }),
    ];
    const resumed = resumeHistory(turns, BUDGET) as Turn[];

    expect(resumed.map((turn) => textOf(turn))).toEqual([
      "Second task.",
      "",
      "",
      "Second done.",
      "Third task.",
      "Third done.",
    ]);
    expect(resumed[1]?.content.map((block) => block.type)).toEqual([
      "tool_call",
    ]);
    expect(resultText(resumed, "c1")).toBe(
      "[a result of an earlier run, not kept; read the file or run the command again]",
    );
  });

  test("makes repeated call ids unique, and leaves out what is not a turn", () => {
    const turns = [
      user("Go."),
      assistant(call("0", "grep")),
      result("0", "one"),
      { role: "user", content: "not a turn" },
      assistant(call("0", "grep")),
      result("0", "two"),
    ];
    const resumed = resumeHistory(turns, {
      ...BUDGET,
      resumeTurns: 10,
    }) as Turn[];

    const ids = resumed.flatMap((turn) =>
      turn.content.flatMap((block) =>
        block.type === "tool_call"
          ? [block.id]
          : block.type === "tool_result"
            ? [`result ${block.callId}`]
            : [],
      ),
    );
    expect(ids).toEqual(["0", "result 0", "0#1", "result 0#1"]);
    expect(resultText(resumed, "0#1")).toBe("two");
  });

  test("answers a call the earlier run never answered with a note, in one turn with the results its turn did get", () => {
    const turns = [
      user("Pick a colour."),
      assistant(
        { type: "text", text: "Asking." },
        call("g", "grep"),
        call("q", "question"),
      ),
      result("g", "found"),
    ];
    const resumed = resumeHistory(turns, BUDGET) as Turn[];

    expect(
      resumed.map((turn) =>
        turn.content.map((block) =>
          block.type === "tool_result" ? `result ${block.callId}` : block.type,
        ),
      ),
    ).toEqual([
      ["text"],
      ["text", "tool_call", "tool_call"],
      ["result q", "result g"],
    ]);
    expect(resultText(resumed, "q")).toBe(
      "[left unanswered when the earlier run ended; ask or show it again rather than assume an answer]",
    );
  });

  test("is empty when not even the newest task fits", () => {
    const turns = [
      user("Task."),
      assistant(call("a", "grep")),
      result("a", "1"),
      assistant(call("b", "grep")),
      result("b", "2"),
      assistant({ type: "text", text: "Done." }),
    ];
    expect(resumeHistory(turns, { ...BUDGET, resumeTurns: 5 })).toEqual([]);
  });
});

describe("the compaction policy", () => {
  const model = (overrides: Partial<BoundModel> = {}): BoundModel => ({
    kind: "anthropic",
    model: "claude-test",
    contextTokens: 200_000,
    softCapTokens: 170_000,
    cacheTtlMs: 300_000,
    ...overrides,
  });
  const usage = (input: number, cacheRead = 0, cacheWrite = 0) => ({
    input,
    output: 100,
    cacheRead,
    cacheWrite,
    thinking: 0,
  });

  test("leaves a warm cache alone until the prompt passes the soft cap", () => {
    const signal = { bound: model(), idleMs: 1_000, minColdTokens: 15_000 };
    expect(
      compactionReason({ ...signal, usage: usage(1_000, 168_000) }),
    ).toBeUndefined();
    expect(
      compactionReason({ ...signal, usage: usage(1_000, 169_000, 1_000) }),
    ).toBe("soft-cap");
  });

  test("compacts a cold cache only for a prompt worth rewriting", () => {
    const signal = { bound: model(), idleMs: 300_000, minColdTokens: 15_000 };
    expect(
      compactionReason({ ...signal, usage: usage(14_999) }),
    ).toBeUndefined();
    expect(compactionReason({ ...signal, usage: usage(5_000, 10_000) })).toBe(
      "cache-cold",
    );
  });

  test("asks nothing before the first reply", () => {
    expect(
      compactionReason({
        usage: undefined,
        bound: model(),
        idleMs: 1e9,
        minColdTokens: 0,
      }),
    ).toBeUndefined();
  });
});

test("a run past its model's soft cap compacts with trim-history before each request, and goes on", async () => {
  const shell = defineTool({
    name: "run_shell",
    description: "Runs a command.",
    input: type({ command: "string" }),
    run: () => LONG,
  });
  const spec: AgentDirectorSpec = {
    ref: directorRef("specialist", "coder", "coder"),
    role: "coder",
    prompts: { default: "You build apps." },
    promptVariant: [],
    tools: [shell],
    source: "role/coder",
    conversation: "single",
    toolRoundLimit: 50,
    brakes: {
      noteAfterFailures: 3,
      endAfterFailures: 6,
      noteAfterCheckFailures: 5,
      endAfterCheckFailures: 8,
    },
    compaction: {
      keepTurns: 0,
      maxToolResultChars: 100,
      resumeTurns: 10,
      minColdTokens: 15_000,
    },
    onFailure: "fail",
    delegates: false,
    wording: {
      holds: { held: "{reasons}", notFinished: "{reasons}" },
      failures: { default: "failed" },
      brakes: {
        repeatedFailure: "{latest}",
        repeatedCheckFailureEnd: "",
        blockedRule: "",
      },
      childEnded: {
        lead: "",
        completed: "",
        failed: "",
        cancelled: "",
        presents: "",
      },
    },
    contextOf: (use): ToolContext => ({
      role: "coder",
      call: use.call,
      signal: use.signal,
      hub: {} as ToolContext["hub"],
      workspace: undefined,
      credentials: {
        http: () => Promise.resolve(undefined),
        ssh: () => Promise.resolve(undefined),
      },
    }),
  };
  const big = { usage: { input: 2_000 } };
  const run = await runScripted(
    agentDirector(spec),
    [
      { ...callTool("run_shell", { command: "npm test" }), ...big },
      { ...callTool("run_shell", { command: "npm test" }), ...big },
      "Done.",
    ],
    {
      adapters: {
        finishChecks: () =>
          Promise.resolve({ accessRefused: false, holds: [] }),
        boundModel: () =>
          Promise.resolve({
            kind: "anthropic",
            model: "claude-test",
            contextTokens: 4_000,
            softCapTokens: 1_500,
            cacheTtlMs: 300_000,
          }),
      },
    },
  );

  expect(run.status).toBe("completed");
  const compactions = run.events.filter(
    (event) => event.kind === "turn.compacted",
  );
  expect(compactions.map((event) => event.data)).toMatchObject([
    { compactor: "trim-history", reason: "soft-cap" },
    { compactor: "trim-history", reason: "soft-cap" },
  ]);
  expect(textOf(run.conversation.at(-1)!)).toBe("Done.");
});
