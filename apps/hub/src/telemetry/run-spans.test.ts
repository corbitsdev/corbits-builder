import { describe, expect, test } from "bun:test";
import type { RunEvent } from "@corbits-builder/run-control";
import { createRunSpans } from "./run-spans.ts";

const context = {
  tenantId: "tenant_a",
  projectId: "project_a",
  role: "designer",
};
const secret = "distinctive-content-keep-private";
const at = (ms: number) =>
  new Date(Date.UTC(2026, 11, 14, 10, 0, 0, ms)).toISOString();
const t = (ms: number) => Date.parse(at(ms));

const events: RunEvent[] = [
  { kind: "message", seq: 1, at: at(100), inputId: "in", principal: "u1" },
  { kind: "inference-issued", seq: 2, at: at(101), intentId: "i1" },
  { kind: "inference-settled", seq: 3, at: at(102), intentId: "i1", ok: true },
  {
    kind: "usage",
    seq: 4,
    at: at(102),
    source: { sourceId: "provider", model: "actual" },
    input: 12,
    output: 34,
    cacheRead: 5,
    cacheWrite: 7,
    thinking: 0,
  },
  {
    kind: "turn",
    seq: 5,
    at: at(102),
    entry: {
      seq: 5,
      at: at(102),
      role: "assistant",
      content: [
        { type: "text", text: secret },
        {
          type: "tool_call",
          id: "call",
          name: "read_file",
          arguments: { path: secret },
        },
      ],
    },
  },
  {
    kind: "tool-issued",
    seq: 6,
    at: at(103),
    callId: "call",
    name: "read_file",
    arguments: { path: secret },
  },
  {
    kind: "tool-settled",
    seq: 7,
    at: at(104),
    callId: "call",
    content: secret,
  },
  { kind: "rested", seq: 8, at: at(105) },
];

describe("run spans", () => {
  test("a turn, its model call and its tool call, with their parents and the log's times", () => {
    const tracker = createRunSpans({ captureContent: false });
    const spans = events.flatMap((event) =>
      tracker.accept("run_a", context, event),
    );
    expect(spans).toHaveLength(3);
    const [model, tool, turn] = spans;
    expect(turn).toMatchObject({
      kind: "turn",
      traceKey: "run_a:1",
      key: "turn",
      startTime: t(100),
      endTime: t(105),
    });
    expect(turn?.error).toBeUndefined();
    expect(model).toMatchObject({
      name: "chat actual",
      kind: "model",
      parentKey: "turn",
      startTime: t(101),
      endTime: t(102),
    });
    expect(model?.attributes).toMatchObject({
      "gen_ai.provider.name": "provider",
      "gen_ai.response.model": "actual",
      "gen_ai.usage.input_tokens": 24,
      "gen_ai.usage.output_tokens": 34,
      "corbits.project.id": "project_a",
      "corbits.agent.role": "designer",
    });
    expect(tool).toMatchObject({
      name: "execute_tool read_file",
      kind: "tool",
      startTime: t(103),
      endTime: t(104),
    });
    expect(JSON.stringify(spans)).not.toContain(secret);
  });

  test("content is recorded only when asked for", () => {
    const tracker = createRunSpans({ captureContent: true });
    const spans = events.flatMap((event) =>
      tracker.accept("run_a", context, event),
    );
    expect(JSON.stringify(spans)).toContain(secret);
  });

  test("a failed model call and a failed run end with their errors", () => {
    const tracker = createRunSpans({ captureContent: false });
    const spans = [
      events[0],
      events[1],
      {
        kind: "inference-settled",
        seq: 3,
        at: at(102),
        intentId: "i1",
        ok: false,
        failure: { code: "model-unauthorized", message: "Bad key." },
      },
      {
        kind: "ended",
        seq: 4,
        at: at(103),
        status: "failed",
        failure: { code: "model-unauthorized", message: "Bad key." },
      },
    ].flatMap((event) => tracker.accept("run_a", context, event as RunEvent));
    expect(spans.map((span) => [span.kind, span.error])).toEqual([
      ["model", "Bad key."],
      ["turn", "Bad key."],
    ]);
  });

  test("shutdown ends open turns and their work as unfinished", () => {
    const tracker = createRunSpans({ captureContent: false });
    for (const event of events.slice(0, 2))
      tracker.accept("run_a", context, event);
    const spans = tracker.shutdown(t(200));
    expect(spans.map((span) => [span.kind, span.endTime, span.error])).toEqual([
      ["model", t(200), "Hub shut down before turn completed"],
      ["turn", t(200), "Hub shut down before turn completed"],
    ]);
  });

  test("events before any wake start no turn", () => {
    const tracker = createRunSpans({ captureContent: false });
    expect(tracker.accept("run_a", context, events[1] as RunEvent)).toEqual([]);
    expect(tracker.shutdown(t(200))).toEqual([]);
  });
});
