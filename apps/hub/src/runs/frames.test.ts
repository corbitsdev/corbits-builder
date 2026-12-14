import { describe, expect, test } from "bun:test";
import type { OpenGate, RunEvent } from "@corbits-builder/run-control";
import type { LivePartial } from "./delta-bus.ts";
import { createRunFrames, type StreamMessage } from "./frames.ts";

const at = "2026-12-14T10:00:00.000Z";

const gate = (type: OpenGate["type"], request: unknown): OpenGate => ({
  runId: "r1",
  directorRef: "coordinator",
  gateId: "g1",
  type,
  request,
  openedAt: at,
});

const partial = (overrides: Partial<LivePartial>): LivePartial => ({
  intentId: "i1",
  attempt: 0,
  text: "",
  toolCalls: [],
  ...overrides,
});

const runFrames = (messages: readonly StreamMessage[]) =>
  messages.flatMap((message) =>
    message.event === "run" ? [message.frame] : [],
  );

describe("frames from the log", () => {
  test("a message is a mail event, then message.run.started", () => {
    const messages = createRunFrames("r1").fromEvent({
      kind: "message",
      seq: 3,
      at,
      inputId: "in-1",
      principal: "u1",
    });
    expect(messages[0]).toEqual({
      event: "mail",
      data: { id: "in-1", direction: "inbound" },
    });
    expect(messages[1]).toEqual({
      event: "run",
      id: "3",
      frame: {
        type: "message.run.started",
        seq: 3,
        data: { messageId: "in-1", receivedAt: Date.parse(at) },
      },
    });
  });

  test("an issued inference is inference.start", () => {
    expect(
      runFrames(
        createRunFrames("r1").fromEvent({
          kind: "inference-issued",
          seq: 4,
          at,
          intentId: "i1",
        }),
      ),
    ).toEqual([{ type: "inference.start", seq: 4, data: {} }]);
  });

  test("a settled inference closes the turn's calls the bus did not, then is done", () => {
    const frames = createRunFrames("r1");
    frames.fromEvent({ kind: "inference-issued", seq: 4, at, intentId: "i1" });
    frames.fromPartial(
      partial({
        toolCalls: [
          {
            id: "c1",
            name: "discover",
            partialArguments: "{}",
            complete: true,
          },
        ],
      }),
    );
    expect(
      frames.fromEvent({
        kind: "inference-settled",
        seq: 5,
        at,
        intentId: "i1",
        ok: true,
      }),
    ).toEqual([]);
    expect(
      frames.fromEvent({
        kind: "usage",
        seq: 6,
        at,
        source: { sourceId: "s" },
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        thinking: 0,
      }),
    ).toEqual([]);
    const ended = runFrames(
      frames.fromEvent({
        kind: "turn",
        seq: 7,
        at,
        entry: {
          seq: 7,
          at,
          role: "assistant",
          content: [
            { type: "text", text: "Looking." },
            { type: "tool_call", id: "c1", name: "discover", arguments: {} },
            { type: "tool_call", id: "c2", name: "plan", arguments: { a: 1 } },
          ],
        },
      }),
    );
    expect(ended).toEqual([
      {
        type: "inference.tool_call.end",
        seq: 7,
        data: { callId: "c2", name: "plan", arguments: { a: 1 } },
      },
      { type: "inference.done", seq: 7, data: {} },
    ]);
  });

  test("a settled inference with no turn after it is done before the next frame", () => {
    const frames = createRunFrames("r1");
    frames.fromEvent({ kind: "inference-issued", seq: 4, at, intentId: "i1" });
    frames.fromEvent({
      kind: "inference-settled",
      seq: 5,
      at,
      intentId: "i1",
      ok: true,
    });
    expect(
      runFrames(frames.fromEvent({ kind: "rested", seq: 6, at })).map(
        (f) => f.type,
      ),
    ).toEqual(["inference.done", "message.run.ended"]);
  });

  test("a failed inference is inference.error", () => {
    const frames = createRunFrames("r1");
    frames.fromEvent({ kind: "inference-issued", seq: 4, at, intentId: "i1" });
    expect(
      runFrames(
        frames.fromEvent({
          kind: "inference-settled",
          seq: 5,
          at,
          intentId: "i1",
          ok: false,
          failure: {
            code: "model-unauthorized",
            message: "Incorrect API key.",
          },
        }),
      ),
    ).toEqual([
      {
        type: "inference.error",
        seq: 5,
        data: {
          error: { code: "model-unauthorized", message: "Incorrect API key." },
        },
      },
    ]);
  });

  test("a settled tool is tool.done with its result's text", () => {
    expect(
      runFrames(
        createRunFrames("r1").fromEvent({
          kind: "tool-settled",
          seq: 8,
          at,
          callId: "c1",
          content: [{ type: "text", text: "found" }],
          isError: true,
        }),
      ),
    ).toEqual([
      {
        type: "tool.done",
        seq: 8,
        data: { result: { callId: "c1", content: "found", isError: true } },
      },
    ]);
  });

  test("the done checks' result carries their record, and no other result its detail", () => {
    const frames = createRunFrames("r1");
    expect(
      runFrames(
        frames.fromEvent({
          kind: "tool-settled",
          seq: 7,
          at,
          callId: "c_change",
          content: "started",
          detail: { delegation: [] },
        }),
      ),
    ).toEqual([
      {
        type: "tool.done",
        seq: 7,
        data: { result: { callId: "c_change", content: "started" } },
      },
    ]);
    const detail = {
      results: [{ check: "builds", result: "fail", summary: "", evidence: [] }],
    };
    const call = { callId: "done-checks-1", seq: 8, at };
    expect(
      runFrames([
        ...frames.fromEvent({
          kind: "tool-issued",
          ...call,
          name: "run_done_checks",
          arguments: { plugin: "coder", checks: ["builds"] },
        }),
        ...frames.fromEvent({
          kind: "tool-settled",
          ...call,
          content: JSON.stringify(detail),
          detail,
        }),
      ]),
    ).toEqual([
      {
        type: "tool.done",
        seq: 8,
        data: {
          result: {
            callId: "done-checks-1",
            content: JSON.stringify(detail),
            detail,
          },
        },
      },
    ]);
  });

  test("a call waiting on a person's answer shows no result", () => {
    expect(
      createRunFrames("r1").fromEvent({
        kind: "tool-settled",
        seq: 9,
        at,
        callId: "c_ask",
        content: "",
        pending: true,
      }),
    ).toEqual([]);
  });

  test("resting, and waiting on an answer, end the message run", () => {
    const frames = createRunFrames("r1");
    const ended = { type: "message.run.ended", data: { status: "completed" } };
    expect(runFrames(frames.fromEvent({ kind: "rested", seq: 9, at }))).toEqual(
      [{ ...ended, seq: 9 }],
    );
    expect(
      runFrames(
        frames.fromEvent({
          kind: "gate-opened",
          seq: 10,
          at,
          gate: gate("answer", { kind: "question", questions: [] }),
        }),
      ),
    ).toEqual([{ ...ended, seq: 10 }]);
    expect(
      frames.fromEvent({
        kind: "gate-opened",
        seq: 11,
        at,
        gate: gate("approval", { kind: "tool-approval" }),
      }),
    ).toEqual([]);
  });

  test("a run no person started opens a message run named for the run", () => {
    expect(
      runFrames(
        createRunFrames("r1").fromEvent({ kind: "started", seq: 1, at }),
      ),
    ).toEqual([
      {
        type: "message.run.started",
        seq: 1,
        data: { messageId: "r1", receivedAt: Date.parse(at) },
      },
    ]);
  });

  const end = (status: "completed" | "cancelled" | "failed"): RunEvent => ({
    kind: "ended",
    seq: 12,
    at,
    status,
    ...(status === "failed"
      ? { failure: { code: "failed", message: "It broke." } }
      : {}),
  });

  test("an end closes the open message run with its status, and a failure says why first", () => {
    expect(
      runFrames(createRunFrames("r1").fromEvent(end("cancelled"))),
    ).toEqual([
      { type: "message.run.ended", seq: 12, data: { status: "cancelled" } },
    ]);
    expect(runFrames(createRunFrames("r1").fromEvent(end("failed")))).toEqual([
      {
        type: "reactor.error",
        seq: 12,
        data: { error: "It broke.", fatal: true },
      },
      { type: "message.run.ended", seq: 12, data: { status: "failed" } },
    ]);
  });

  test("an end right after the message run closed sends nothing more", () => {
    const frames = createRunFrames("r1");
    frames.fromEvent({ kind: "rested", seq: 11, at });
    expect(frames.fromEvent(end("completed"))).toEqual([]);
  });
});

describe("frames from live partials", () => {
  test("text and thinking changes carry the cumulative partial, with thinking once it arrived and no seq", () => {
    const frames = createRunFrames("r1");
    frames.fromEvent({ kind: "inference-issued", seq: 4, at, intentId: "i1" });
    expect(frames.fromPartial(partial({ text: "Hel" }))).toEqual([
      {
        event: "run",
        frame: {
          type: "inference.text.delta",
          data: { partial: { text: "Hel", toolCalls: [] } },
        },
      },
    ]);
    expect(
      runFrames(frames.fromPartial(partial({ text: "Hel", thinking: "Hm" }))),
    ).toEqual([
      {
        type: "inference.thinking.delta",
        data: { partial: { text: "Hel", thinking: "Hm", toolCalls: [] } },
      },
    ]);
  });

  test("a call that became complete yields its end once", () => {
    const frames = createRunFrames("r1");
    frames.fromEvent({ kind: "inference-issued", seq: 4, at, intentId: "i1" });
    const call = { id: "c1", name: "discover", partialArguments: '{"q":"x"}' };
    expect(
      runFrames(
        frames.fromPartial(
          partial({ toolCalls: [{ ...call, complete: false }] }),
        ),
      ).map((frame) => frame.type),
    ).toEqual(["inference.tool_call.delta"]);
    const closing = runFrames(
      frames.fromPartial(partial({ toolCalls: [{ ...call, complete: true }] })),
    );
    expect(closing).toEqual([
      {
        type: "inference.tool_call.end",
        data: {
          callId: "c1",
          name: "discover",
          arguments: { q: "x" },
          partial: { text: "", toolCalls: [call] },
        },
      },
    ]);
    expect(
      frames
        .fromPartial(
          partial({ text: "ok", toolCalls: [{ ...call, complete: true }] }),
        )
        .map((message) => message.event === "run" && message.frame.type),
    ).toEqual(["inference.text.delta"]);
  });

  test("a partial before its intent is read opens the call; a new attempt opens it again", () => {
    const frames = createRunFrames("r1");
    expect(
      runFrames(frames.fromPartial(partial({ text: "a" }))).map((f) => f.type),
    ).toEqual(["inference.start", "inference.text.delta"]);
    expect(
      frames.fromEvent({
        kind: "inference-issued",
        seq: 4,
        at,
        intentId: "i1",
      }),
    ).toEqual([]);
    expect(
      runFrames(frames.fromPartial(partial({ attempt: 1, text: "b" }))).map(
        (f) => f.type,
      ),
    ).toEqual(["inference.start", "inference.text.delta"]);
  });
});
