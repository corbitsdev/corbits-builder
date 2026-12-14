import { describe, expect, test } from "bun:test";
import type {
  ConversationEntry,
  OpenGate,
  RunEvent,
  RunRecord,
} from "@corbits-builder/run-control";
import { declineNote } from "../config/decline.ts";
import type { Database } from "../db/index.ts";
import {
  readConversation,
  readRunSteps,
  runThreads,
  runTurns,
  savedSteps,
} from "./conversation.ts";
import { createDeltaBus } from "./delta-bus.ts";
import { fakeRunControl } from "./run-control.testing.ts";

const at = (second: number) =>
  new Date(Date.UTC(2026, 11, 14, 10, 0, second)).toISOString();
const actor = { principal: "u1", scope: {} };
const noDatabase = {} as Database;

const turn = (
  seq: number,
  entry: Omit<ConversationEntry, "seq" | "at">,
): RunEvent => ({
  kind: "turn",
  seq,
  at: at(seq),
  entry: { seq, at: at(seq), ...entry },
});

const record = (overrides: Partial<RunRecord>): RunRecord => ({
  runId: "r1",
  rootRunId: "r1",
  directorRef: "coordinator",
  status: "running",
  waiting: "idle",
  labels: { project: "p1" },
  startedAt: at(0),
  head: 1,
  ...overrides,
});

describe("runTurns", () => {
  test("the person's messages, the coordinator's words and a declined approval's words", () => {
    const turns = runTurns([
      turn(1, {
        role: "user",
        principal: "u1",
        inputId: "in",
        content: [{ type: "text", text: "A weather app." }],
      }),
      turn(2, {
        role: "assistant",
        content: [
          { type: "text", text: "On it." },
          { type: "tool_call", id: "c", name: "plan", arguments: {} },
        ],
      }),
      turn(3, {
        role: "user",
        content: [
          {
            type: "text",
            text: "Hub note, not from the person: the writer ended.",
          },
        ],
      }),
      turn(4, {
        role: "assistant",
        content: [
          { type: "tool_call", id: "c2", name: "execute", arguments: {} },
        ],
      }),
      {
        kind: "gate-opened",
        seq: 5,
        at: at(5),
        gate: {
          gateId: "g",
          type: "approval",
          request: {
            kind: "tool-approval",
            toolDefinition: {
              name: "deploy",
              description: "",
              inputSchema: {},
            },
            toolArguments: {},
          },
        },
      },
      {
        kind: "gate-answered",
        seq: 6,
        at: at(6),
        gateId: "g",
        decision: "denied",
        reason: declineNote("Not yet."),
      },
    ]);
    expect(turns).toEqual([
      { role: "person", text: "A weather app.", at: Date.parse(at(1)) },
      { role: "assistant", text: "On it.", at: Date.parse(at(2)) },
      { role: "person", text: "Not yet.", at: Date.parse(at(6)) },
    ]);
  });

  test("the hub's note of a child that failed, and not of one that completed", () => {
    const note = (seq: number, text: string) =>
      turn(seq, { role: "user", content: [{ type: "text", text }] });
    const turns = runTurns([
      {
        kind: "child-ended",
        seq: 1,
        at: at(1),
        childRunId: "c1",
        status: "completed",
        output: "Filed.",
      },
      note(2, "Hub note, not from the person: The writer's write finished."),
      {
        kind: "child-ended",
        seq: 3,
        at: at(3),
        childRunId: "c2",
        status: "failed",
        failure: { code: "model-unauthorized", message: "Bad key." },
      },
      note(4, "Hub note, not from the person: The coder's build stopped."),
    ]);
    expect(turns).toEqual([
      {
        role: "person",
        text: "Hub note, not from the person: The coder's build stopped.",
        at: Date.parse(at(4)),
      },
    ]);
  });
});

describe("runThreads", () => {
  test("one per child: its assignment, then its result once it completed", () => {
    const threads = runThreads(
      [
        {
          kind: "child-started",
          seq: 1,
          at: at(1),
          childRunId: "c1",
          directorRef: "specialist/writer/writer",
          input: { content: "Write the constraints." },
        },
        {
          kind: "child-started",
          seq: 2,
          at: at(2),
          childRunId: "c2",
          directorRef: "specialist/coder/coder",
          input: { content: "Change it." },
        },
        {
          kind: "child-ended",
          seq: 3,
          at: at(3),
          childRunId: "c1",
          status: "completed",
          output: "Filed.",
        },
        {
          kind: "child-ended",
          seq: 4,
          at: at(4),
          childRunId: "c2",
          status: "failed",
          failure: { code: "model-unauthorized", message: "Bad key." },
        },
      ],
      new Map([["c1", "writer"]]),
    );
    expect(threads).toEqual([
      {
        id: "c1",
        participants: ["writer"],
        turns: [
          {
            role: "assistant",
            text: "Write the constraints.",
            at: Date.parse(at(1)),
          },
          {
            role: "participant",
            sender: "writer",
            text: "Filed.",
            at: Date.parse(at(3)),
          },
        ],
      },
      {
        id: "c2",
        participants: ["c2"],
        turns: [
          { role: "assistant", text: "Change it.", at: Date.parse(at(2)) },
        ],
      },
    ]);
  });
});

describe("readConversation", () => {
  test("every coordinator run's turns, the active run's events, and the open questions of other runs", async () => {
    const childGate: OpenGate = {
      runId: "child",
      directorRef: "specialist/keyholder/keyholder",
      gateId: "g9",
      type: "answer",
      request: {
        kind: "screen",
        resume: "result",
        plugin: "keyholder",
        action: "key-form",
        input: {},
      },
      openedAt: at(30),
    };
    const events: Record<string, RunEvent[]> = {
      old: [
        turn(1, {
          role: "user",
          principal: "u1",
          content: [{ type: "text", text: "First." }],
        }),
        { kind: "ended", seq: 2, at: at(2), status: "cancelled" },
      ],
      now: [
        turn(1, {
          role: "user",
          principal: "u1",
          content: [{ type: "text", text: "Second." }],
        }),
        { kind: "rested", seq: 2, at: at(20) },
      ],
    };
    const runs = fakeRunControl({
      events: async (_actor, runId) => ({ events: events[runId] ?? [] }),
      gates: async () => [childGate],
    });
    const conversation = await readConversation(
      {
        db: noDatabase,
        runs,
        coordinators: {
          active: async () => ({ runId: "now" }),
          history: async () => [
            { runId: "now", startedAt: new Date(at(10)) },
            { runId: "old", startedAt: new Date(at(0)) },
          ],
        },
      },
      actor,
      "p1",
    );
    expect(conversation.runId).toBe("now");
    expect(conversation.events.map((event) => event.type)).toEqual([
      "SignalAwaited",
    ]);
    expect(conversation.turns?.map((t) => t.text)).toEqual([
      "First.",
      "Second.",
    ]);
    expect(conversation.questions).toEqual([
      {
        at: Date.parse(at(30)),
        gateRef: "child~g9",
        asked: { plugin: "keyholder", action: "key-form", input: {} },
        status: "open",
      },
    ]);
  });
});

describe("run steps", () => {
  const entries: ConversationEntry[] = [
    {
      seq: 2,
      at: at(2),
      role: "assistant",
      content: [
        {
          type: "tool_call",
          id: "c1",
          name: "discover",
          arguments: { query: "x" },
        },
      ],
    },
    {
      seq: 3,
      at: at(3),
      role: "user",
      content: [
        {
          type: "tool_result",
          callId: "c1",
          content: [{ type: "text", text: "writer" }],
        },
      ],
    },
    {
      seq: 4,
      at: at(4),
      role: "assistant",
      content: [
        {
          type: "tool_call",
          id: "c2",
          name: "report_blocked",
          arguments: { reason: "No key.", tried: "Asked." },
        },
      ],
    },
  ];

  test("saved calls with their results' text", () => {
    expect(savedSteps(entries).slice(0, 1)).toEqual([
      {
        callId: "c1",
        name: "discover",
        arguments: { query: "x" },
        at: Date.parse(at(2)),
        result: { content: "writer", isError: false },
      },
    ]);
  });

  test("status, failure, the block a blocked run reported, and a finished call not yet saved", async () => {
    const deltas = createDeltaBus();
    deltas.publish({
      runId: "r1",
      intentId: "i9",
      attempt: 0,
      ordinal: 0,
      deltas: [
        { type: "tool_call", id: "c3", name: "plan", argumentsJson: "{}" },
        { type: "text", text: "and" },
      ],
    });
    const steps = await readRunSteps(
      {
        deltas,
        runs: fakeRunControl({
          status: async () =>
            record({
              status: "failed",
              failure: { code: "blocked", message: "Blocked." },
            }),
          conversation: async () => entries,
        }),
      },
      actor,
      "r1",
    );
    expect(steps.status).toBe("failed");
    expect(steps.error).toBe("Blocked.");
    expect(steps.blocked).toEqual({ reason: "No key.", tried: "Asked." });
    expect(steps.steps.map((step) => step.callId)).toEqual(["c1", "c2", "c3"]);
  });

  test("a run no worker has taken is pending", async () => {
    const steps = await readRunSteps(
      {
        deltas: createDeltaBus(),
        runs: fakeRunControl({
          status: async () =>
            record({ status: "pending", waiting: "starting" }),
          conversation: async () => [],
        }),
      },
      actor,
      "r1",
    );
    expect(steps).toEqual({ status: "pending", steps: [] });
  });
});
