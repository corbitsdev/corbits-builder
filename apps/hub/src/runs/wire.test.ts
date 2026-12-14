import { describe, expect, test } from "bun:test";
import type { OpenGate, RunEvent } from "@corbits-builder/run-control";
import { runQuestions, wireEvents } from "./wire.ts";

const at = "2026-12-14T10:00:00.000Z";
const questions = [
  {
    id: "q1",
    header: "Audience",
    question: "Who signs up?",
    options: [{ label: "Parents", description: "" }],
    multiple: false,
    custom: true,
  },
];
const screen = {
  kind: "screen",
  resume: "rerun",
  plugin: "keyholder",
  action: "key-form",
  input: {},
};
const toolApproval = {
  kind: "tool-approval",
  toolDefinition: {
    name: "install_packages",
    description: "",
    inputSchema: {},
  },
  toolArguments: { packages: ["left-pad"] },
};

const opened = (
  seq: number,
  type: OpenGate["type"],
  request: unknown,
  gateId = `g${String(seq)}`,
): RunEvent => ({
  kind: "gate-opened",
  seq,
  at,
  gate: { gateId, type, request },
});

describe("wireEvents", () => {
  test("a rest awaits the person's input", () => {
    expect(wireEvents([{ kind: "rested", seq: 5, at }])).toEqual([
      {
        seq: 5,
        type: "SignalAwaited",
        body: { seq: 5, type: "SignalAwaited", at, parkKind: "input" },
      },
    ]);
  });

  test("a message and an answer are received signals", () => {
    const events = wireEvents([
      { kind: "message", seq: 6, at, inputId: "in-1", principal: "u1" },
      {
        kind: "gate-answered",
        seq: 7,
        at,
        gateId: "g1",
        content: { answers: { q1: ["Parents"] } },
      },
    ]);
    expect(events.map((event) => [event.seq, event.type])).toEqual([
      [6, "SignalReceived"],
      [7, "SignalReceived"],
    ]);
  });

  test("a failed end is RunFailed with its message", () => {
    expect(
      wireEvents([
        {
          kind: "ended",
          seq: 10,
          at,
          status: "failed",
          failure: { code: "failed", message: "It broke." },
        },
      ])[0],
    ).toMatchObject({ type: "RunFailed", body: { message: "It broke." } });
  });

  test("Core's other events are not the conversation's", () => {
    expect(
      wireEvents([
        { kind: "started", seq: 1, at },
        { kind: "inference-issued", seq: 2, at, intentId: "i" },
        { kind: "compacted", seq: 3, at, reason: "budget" },
        opened(4, "answer", { kind: "question", questions }),
        opened(5, "approval", screen),
        opened(6, "approval", toolApproval),
        { kind: "timer", seq: 7, at, timerId: "t1" },
        { kind: "ended", seq: 8, at, status: "completed" },
      ]),
    ).toEqual([]);
  });
});

describe("runQuestions", () => {
  test("open, answered with what fits, and closed when the run ends or a decision answers", () => {
    const asked = runQuestions("r1", [
      opened(1, "answer", { kind: "question", questions }),
      opened(2, "approval", screen),
      opened(3, "answer", { kind: "question", questions }),
      opened(4, "approval", toolApproval),
      {
        kind: "gate-answered",
        seq: 5,
        at,
        gateId: "g1",
        content: {
          answers: [{ question: "Who signs up?", answer: ["Parents"] }],
        },
      },
      { kind: "gate-answered", seq: 6, at, gateId: "g2", decision: "approved" },
    ]);
    expect(
      asked.map((question) => [question.gateRef, question.status]),
    ).toEqual([
      ["r1~g1", "answered"],
      ["r1~g2", "closed"],
      ["r1~g3", "open"],
    ]);
    expect(asked[0]).toMatchObject({
      answer: { answers: { q1: ["Parents"] } },
    });
    const ended = runQuestions("r1", [
      opened(1, "answer", { kind: "question", questions }),
      { kind: "ended", seq: 2, at, status: "cancelled" },
    ]);
    expect(ended[0]?.status).toBe("closed");
  });
});
