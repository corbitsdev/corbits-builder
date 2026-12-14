import { describe, expect, test } from "bun:test";
import type {
  Event,
  ModuleDecisionEvent,
} from "@corbits-experimental/core-protocol";
import { mappedEvent, newMemory, restsAfter } from "./map.ts";

const decision = (kind: `${string}:${string}`, data: unknown) =>
  ({
    v: 1,
    runId: "run-1",
    seq: 7,
    id: "event-7",
    at: "2026-12-14T00:00:00.000Z",
    actor: { executorId: "executor-1", lease: 1 },
    kind,
    data: { data },
  }) satisfies ModuleDecisionEvent;

describe("a module's decisions", () => {
  test("a call the director made itself is shown as the call and its result", () => {
    const event = decision("supervision:called", {
      call: { id: "checks-1", name: "checks", arguments: { a: 1 } },
      result: { content: "passed", detail: { passed: true } },
    });

    expect(mappedEvent(event, newMemory())).toEqual([
      {
        kind: "tool-issued",
        seq: 7,
        at: event.at,
        callId: "checks-1",
        name: "checks",
        arguments: { a: 1 },
      },
      {
        kind: "tool-settled",
        seq: 7,
        at: event.at,
        callId: "checks-1",
        content: "passed",
        detail: { passed: true },
      },
    ]);
  });

  test("any other decision is not shown", () => {
    const event = decision("supervision:held", { note: "Not yet." });

    expect(mappedEvent(event, newMemory())).toEqual([]);
  });
});

describe("a tool's result", () => {
  test("a result that waits on a person says so", () => {
    const event = {
      v: 1,
      runId: "run-1",
      seq: 9,
      id: "event-9",
      at: "2026-12-14T00:00:00.000Z",
      actor: { executorId: "executor-1", lease: 1 },
      kind: "outcome.tools.run",
      causationId: "intent-1",
      data: {
        intentId: "intent-1",
        result: {
          ok: true,
          output: {
            result: {
              callId: "c_ask",
              content: "",
              pending: { request: { kind: "question", questions: [] } },
            },
          },
        },
      },
    } as unknown as Event;

    expect(mappedEvent(event, newMemory())).toEqual([
      {
        kind: "tool-settled",
        seq: 9,
        at: "2026-12-14T00:00:00.000Z",
        callId: "c_ask",
        content: "",
        pending: true,
      },
    ]);
  });
});

describe("resting on a reply", () => {
  const at = "2026-12-14T00:00:00.000Z";
  const actor = { executorId: "executor-1", lease: 1 };
  const reply = {
    v: 1,
    runId: "run-1",
    seq: 5,
    id: "event-5",
    at,
    actor,
    causationId: "outcome-4",
    kind: "turn.appended",
    data: {
      turn: {
        role: "assistant",
        content: [{ type: "text", text: "Done." }],
        at,
      },
    },
  } as Event;

  test("a reply whose batch issues a check does not rest, though the intent names no cause", () => {
    const check = {
      v: 1,
      runId: "run-1",
      seq: 6,
      id: "event-6",
      at,
      actor,
      kind: "intent.supervision:finishChecks",
      data: { intentId: "after-5", input: {} },
    } as Event;
    expect(restsAfter(reply, [check])).toBe(false);
  });

  test("a reply followed by the next input rests", () => {
    const message = {
      v: 1,
      runId: "run-1",
      seq: 6,
      id: "event-6",
      at,
      actor,
      kind: "input.message",
      data: { inputId: "m-1", message: { content: "Next" } },
    } as Event;
    expect(restsAfter(reply, [message])).toBe(true);
    expect(restsAfter(reply, [])).toBeUndefined();
  });
});
