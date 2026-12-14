import { describe, expect, test } from "bun:test";
import { createThrashDetector, THRASH_HALT_AT, THRASH_WARN_AT, withThrashHalt } from "@corbits-builder/ai/agent";
import { keepRecent, summarizeDropped } from "@corbits-builder/ai/compaction";
import type { Model } from "@corbits-builder/ai/models";
import { LookCall, stepArgs } from "@corbits-builder/isolation/look";
import type { ConversationTurn, ReactorCapabilities, ReactorDirector, ReactorState } from "@intx/types/runtime";
import { type } from "arktype";

function makeStubCaps(): ReactorCapabilities {
  return {
    infer: (req: unknown) => ({ type: "infer", request: req }),
    executeTools: (calls: unknown, parallel: unknown, fromResume: unknown) => ({ type: "execute_tools", calls, parallel, fromResume }),
    reply: (content: unknown) => ({ type: "reply", content }),
    wait: () => ({ type: "wait" }),
    done: () => ({ type: "done" }),
    checkpoint: (label: unknown) => ({ type: "checkpoint", label }),
    compact: (strategy: unknown, reason: unknown) => ({ type: "compact", strategy, reason }),
    abort: (reason: unknown) => ({ type: "abort", reason }),
  } as unknown as ReactorCapabilities;
}

const STUB_STATE = {} as ReactorState;

function makeTestModel(contextWindow: number): Model {
  return {
    provider: "anthropic",
    model: "claude-sonnet-4-5",
    baseURL: "https://api.anthropic.com",
    key: "test-key",
    contextWindow,
    maxTokens: 200,
  };
}

function makeSampleTurns(): ConversationTurn[] {
  const ts = 1_700_000_000_000;
  return [
    { role: "user", timestamp: ts, content: [{ type: "text", text: "Build a billing dashboard app with dark mode." }] },
    { role: "user", timestamp: ts + 1, content: [{ type: "text", text: "We decided to use PostgreSQL and Stripe webhooks for billing." }] },
    {
      role: "assistant",
      timestamp: ts + 2,
      content: [
        { type: "text", text: "Decision confirmed: saving the build plan and testing the database migration." },
        { type: "tool_call", id: "call-save-1", name: "shell", arguments: { command: "builder files save docs/build_plan.md --kind build_plan" } },
        { type: "tool_call", id: "call-fail-1", name: "shell", arguments: { command: "bun run db:migrate" } },
        { type: "tool_call", id: "call-q-1", name: "shell", arguments: { command: "builder rules add 'Use Tailwind tokens only'" } },
      ],
    },
    {
      role: "user",
      timestamp: ts + 3,
      content: [
        { type: "tool_result", callId: "call-save-1", content: [{ type: "text", text: "exit code 0\nSaved docs/build_plan.md" }] },
        { type: "tool_result", callId: "call-fail-1", content: [{ type: "text", text: "exit code 1\nError: relation invoices already exists" }] },
        { type: "tool_result", callId: "call-q-1", content: [{ type: "text", text: "exit code 0\nRule saved: Use Tailwind tokens only" }] },
      ],
    },
    { role: "assistant", timestamp: ts + 4, content: [{ type: "text", text: `Working on the next step now. ${"x".repeat(1600)}` }] },
    { role: "user", timestamp: ts + 5, content: [{ type: "text", text: `Continue implementing the invoice table. ${"y".repeat(400)}` }] },
    { role: "assistant", timestamp: ts + 6, content: [{ type: "text", text: "Implementing the invoice table component." }] },
  ];
}

describe("1. Thrash detection in agent loop", () => {
  test("warns at 3 consecutive identical failing signatures and halts at 5", () => {
    const thrash = createThrashDetector();

    const first = thrash.record("bun test", 1);
    expect(first.count).toBe(1);
    expect(first.warning).toBeUndefined();
    expect(first.haltReason).toBeUndefined();

    const second = thrash.record("bun test", 1);
    expect(second.count).toBe(2);
    expect(second.warning).toBeUndefined();
    expect(second.haltReason).toBeUndefined();

    const third = thrash.record("  bun test\n", 1);
    expect(third.count).toBe(THRASH_WARN_AT);
    expect(third.warning).toContain("Stop repeating");
    expect(third.warning).toContain("exit code 1");
    expect(third.haltReason).toBeUndefined();
    expect(thrash.haltReason()).toBeUndefined();

    const fourth = thrash.record("bun test", 1);
    expect(fourth.count).toBe(4);
    expect(fourth.warning).toContain("4/5");
    expect(fourth.haltReason).toBeUndefined();

    const fifth = thrash.record("bun test", 1);
    expect(fifth.count).toBe(THRASH_HALT_AT);
    expect(fifth.haltReason).toContain("5 times in a row");
    expect(fifth.haltReason).toContain("bun test");
    expect(thrash.haltReason()).toBe(fifth.haltReason);
  });

  test("resets consecutive failure count on success or different signature", () => {
    const thrash = createThrashDetector();

    thrash.record("bun test", 1);
    thrash.record("bun test", 1);
    const diffCode = thrash.record("bun test", 2);
    expect(diffCode.count).toBe(1);
    expect(diffCode.warning).toBeUndefined();

    thrash.record("bun test", 2);
    const ok = thrash.record("bun test", 0);
    expect(ok.count).toBe(0);
    expect(thrash.haltReason()).toBeUndefined();

    const afterReset = thrash.record("bun test", 2);
    expect(afterReset.count).toBe(1);
    expect(afterReset.warning).toBeUndefined();
  });

  test("withThrashHalt halts the director cleanly at 5 consecutive failures and resets on new user message", async () => {
    const thrash = createThrashDetector();
    const caps = makeStubCaps();
    const inner: ReactorDirector = {
      decide: async () => [caps.checkpoint("tool-done"), caps.infer({ systemPrompt: "sys", tools: [] })],
    };
    const guarded = withThrashHalt(inner, thrash);

    for (let i = 0; i < 4; i++) thrash.record("bun run build", 2);
    const beforeHalt = await guarded.decide({ type: "tool.done" } as never, STUB_STATE, caps);
    const beforeList = Array.isArray(beforeHalt) ? beforeHalt : [beforeHalt];
    expect(beforeList.some((action) => action.type === "infer")).toBe(true);

    thrash.record("bun run build", 2);
    const halted = await guarded.decide({ type: "tool.done" } as never, STUB_STATE, caps);
    const haltedList = Array.isArray(halted) ? halted : [halted];
    expect(haltedList.some((action) => action.type === "infer")).toBe(false);
    const replyAction = haltedList.find((action) => action.type === "reply");
    expect(replyAction).toBeDefined();
    expect(replyAction && "content" in replyAction ? replyAction.content : "").toContain("5 times in a row");

    const resumed = await guarded.decide({ type: "message.received" } as never, STUB_STATE, caps);
    const resumedList = Array.isArray(resumed) ? resumed : [resumed];
    expect(resumedList.some((action) => action.type === "infer")).toBe(true);
    expect(thrash.haltReason()).toBeUndefined();
  });
});

describe("2. Structured <compaction-summary> in compaction", () => {
  test("preserves dropped user goals, saved files, failed commands, and decisions while keeping raw archive unchanged", async () => {
    const turns = makeSampleTurns();

    const directSummary = summarizeDropped(turns.slice(1, 4));
    expect(directSummary).toContain("<compaction-summary>");
    expect(directSummary).toContain("</compaction-summary>");
    expect(directSummary).toContain("PostgreSQL and Stripe webhooks");
    expect(directSummary).toContain("docs/build_plan.md");
    expect(directSummary).toContain("bun run db:migrate (exit 1");
    expect(directSummary).toContain("Rule saved: Use Tailwind tokens only");

    const compactor = keepRecent(makeTestModel(1600));
    const result = await compactor.apply(turns, { trigger: "prompt overflow", state: STUB_STATE });

    expect(result.record.decisions.leftOutTurns).toBeGreaterThan(0);

    const headText = result.output[0]?.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("\n");
    expect(headText).toContain("<compaction-summary>");
    expect(headText).toContain("docs/build_plan.md");
    expect(headText).toContain("bun run db:migrate");
    expect(headText).toContain("PostgreSQL and Stripe webhooks");

    const archiveBlob = result.blobs?.[0];
    expect(archiveBlob).toBeDefined();
    const archivedTurns = JSON.parse(new TextDecoder().decode(archiveBlob?.bytes)) as ConversationTurn[];
    expect(archivedTurns).toEqual(turns);
  });
});

describe("3. Interactive steps validation in LookCall", () => {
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
