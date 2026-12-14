import { describe, expect, test } from "bun:test";
import type { ConversationTurn, ReactorState } from "@intx/types/runtime";
import { keepRecent, summarizeDropped } from "./compaction.ts";
import type { Model } from "./models.ts";
import { createThrashDetector, THRASH_HALT_AT, THRASH_WARN_AT } from "./thrash.ts";

const EMPTY_REACTOR_STATE: ReactorState = {
  turns: [],
  activeForks: [],
  pendingOperations: [],
  activeGates: [],
  tokenUsage: { inputTokens: 0, outputTokens: 0 },
  lastCycleUsage: null,
  lastCycleSource: null,
  sessionId: "test-session",
};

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

describe("thrash detector", () => {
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

  test("resets consecutive failure count on success, different signature, or explicit reset", () => {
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

    for (let i = 0; i < THRASH_HALT_AT; i += 1) thrash.record("bun run build", 2);
    expect(thrash.haltReason()).toContain("5 times in a row");
    thrash.reset();
    expect(thrash.haltReason()).toBeUndefined();

    const afterReset = thrash.record("bun test", 2);
    expect(afterReset.count).toBe(1);
    expect(afterReset.warning).toBeUndefined();
  });
});

describe("compaction summary and keepRecent", () => {
  test("preserves dropped user goals, saved files, failed commands, and decisions while archiving raw turns", async () => {
    const turns = makeSampleTurns();

    const directSummary = summarizeDropped(turns.slice(1, 4));
    expect(directSummary).toContain("<compaction-summary>");
    expect(directSummary).toContain("</compaction-summary>");
    expect(directSummary).toContain("PostgreSQL and Stripe webhooks");
    expect(directSummary).toContain("docs/build_plan.md");
    expect(directSummary).toContain("bun run db:migrate (exit 1");
    expect(directSummary).toContain("Rule saved: Use Tailwind tokens only");

    const compactor = keepRecent(makeTestModel(1600));
    const result = await compactor.apply(turns, { trigger: "prompt overflow", state: EMPTY_REACTOR_STATE });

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
    const archivedTurns: unknown = JSON.parse(new TextDecoder().decode(archiveBlob?.bytes));
    expect(archivedTurns).toEqual(turns);
  });
});
