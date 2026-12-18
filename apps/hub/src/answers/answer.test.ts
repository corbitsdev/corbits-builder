import { describe, expect, test } from "bun:test";
import type { ScreenAction } from "@corbits-builder/plugin-host/plugins";
import {
  GateClosed,
  type GateAnswer,
  type OpenGate,
} from "@corbits-builder/run-control";
import { RequestError } from "../http/errors.ts";
import { fakeRunControl } from "../runs/run-control.testing.ts";
import { createAnswer, type ScreenEffects } from "./answer.ts";
import type { GateClaims } from "./claims.ts";

const caller = { id: "u1", tenantId: "t1" };
const openedAt = "2026-12-14T10:00:00.000Z";

const screenGate = (type: OpenGate["type"]): OpenGate => ({
  runId: "r1",
  directorRef: "coordinator",
  gateId: "g1",
  type,
  request: {
    kind: "screen",
    resume: type === "answer" ? "result" : "rerun",
    plugin: "writer",
    action: "approve",
    input: { kind: "brief" },
  },
  openedAt,
});

const questionGate: OpenGate = {
  ...screenGate("answer"),
  request: {
    kind: "question",
    questions: [
      {
        id: "q1",
        question: "Who is the card for?",
        header: "Recipient",
        options: [{ label: "Parents", description: "" }],
        multiple: false,
        custom: true,
      },
    ],
  },
};

// A screen whose answer saves a value and settles its plan step; an output without `ok` is refused.
const screen = {
  plugin: "writer",
  action: "approve",
  name: "writer approve",
  answer: (output: unknown) =>
    (output as { ok?: boolean }).ok === true
      ? {
          ok: true,
          values: { "brand.voice": "plain" },
          preferences: {},
          approves: [],
          cancels: [],
          settles: true,
          declines: false,
        }
      : {
          ok: false,
          refusal: { wrong: [] },
          text: "does not fit",
        },
  returns: () => [],
} as unknown as ScreenAction;

function memoryClaims(): GateClaims & { held: Set<string> } {
  const held = new Set<string>();
  const key = (gate: { runId: string; gateId: string }) =>
    `${gate.runId}/${gate.gateId}`;
  return {
    held,
    claim: async (gate) => {
      // A claim is one statement, but two requests interleave around it.
      await Promise.resolve();
      if (held.has(key(gate))) return false;
      held.add(key(gate));
      return true;
    },
    release: async (gate) => {
      held.delete(key(gate));
    },
  };
}

function setup(
  gate: OpenGate,
  options: {
    answer?: (answer: GateAnswer) => Promise<void>;
    replaced?: boolean;
  } = {},
) {
  const calls = { values: 0, settled: 0, answered: [] as GateAnswer[] };
  const effects: ScreenEffects = {
    saveValues: async () => {
      calls.values += 1;
    },
    approve: async () => {},
    savePreferences: async () => {},
    declineStep: async () => {},
    settleStep: async () => {
      calls.settled += 1;
    },
    cancelSteps: async () => {},
  };
  const claims = memoryClaims();
  const answer = createAnswer({
    runs: fakeRunControl({
      gates: async () => [gate],
      answer: async (_actor, _ref, given) => {
        calls.answered.push(given);
        await options.answer?.(given);
      },
    }),
    access: {
      actorFor: async () => ({ principal: "u1", scope: {} }),
      authorizeProject: async () => true,
    },
    coordinators: { replaced: async () => options.replaced ?? false },
    claims,
    screens: async () => [screen],
    effects,
  });
  return { answer, calls, claims };
}

const refusal = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RequestError) return [error.status, error.code];
    throw error;
  }
  return undefined;
};

describe("the answers route's answer", () => {
  test("two answers at once apply the screen's effects once and answer the gate once", async () => {
    const { answer, calls } = setup(screenGate("answer"));
    const results = await Promise.allSettled([
      answer(caller, "p1", "r1~g1", { output: { ok: true } }),
      answer(caller, "p1", "r1~g1", { output: { ok: true } }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    const rejected = results.find((result) => result.status === "rejected");
    expect((rejected as PromiseRejectedResult).reason).toMatchObject({
      status: 409,
      code: "question_not_open",
    });
    expect(calls.values).toBe(1);
    expect(calls.settled).toBe(1);
    expect(calls.answered).toEqual([{ content: { output: { ok: true } } }]);
  });

  test("a screen of a replaced coordinator is refused before its effects apply, though Core still lists its gate", async () => {
    const { answer, calls, claims } = setup(screenGate("answer"), {
      replaced: true,
    });
    expect(
      await refusal(answer(caller, "p1", "r1~g1", { output: { ok: true } })),
    ).toEqual([409, "question_not_open"]);
    expect(claims.held.size).toBe(0);
    expect(calls.values).toBe(0);
    expect(calls.answered).toEqual([]);
  });

  test("an output that does not fit the screen is refused before anything is claimed", async () => {
    const { answer, calls, claims } = setup(screenGate("answer"));
    expect(
      await refusal(answer(caller, "p1", "r1~g1", { output: {} })),
    ).toEqual([400, "answer_refused"]);
    expect(claims.held.size).toBe(0);
    expect(calls.answered).toEqual([]);
  });

  test("a screen that re-runs its call is approved by an output and declined by a reply", async () => {
    const approved = setup(screenGate("approval"));
    await approved.answer(caller, "p1", "r1~g1", { output: { ok: true } });
    expect(approved.calls.answered).toEqual([{ decision: "approved" }]);
    const declined = setup(screenGate("approval"));
    await declined.answer(caller, "p1", "r1~g1", { reply: "Not now." });
    expect(declined.calls.answered).toEqual([
      { decision: "denied", reason: "Not now." },
    ]);
    expect(declined.calls.values).toBe(0);
  });

  test("a question's answer reaches the run with the person's details after their picks", async () => {
    const { answer, calls } = setup(questionGate);
    await answer(caller, "p1", "r1~g1", {
      answers: { q1: ["Parents"] },
      details: { q1: "and grandparents" },
    });
    expect(calls.answered).toEqual([
      {
        content: {
          answers: [
            {
              question: "Who is the card for?",
              answer: ["Parents", "and grandparents"],
            },
          ],
        },
      },
    ]);
  });

  test("an answer that names a question the run did not ask is refused and claims nothing", async () => {
    const { answer, calls, claims } = setup(questionGate);
    expect(
      await refusal(
        answer(caller, "p1", "r1~g1", {
          answers: { q1: ["Parents"] },
          details: { q2: "and grandparents" },
        }),
      ),
    ).toEqual([400, "invalid_answer"]);
    expect(claims.held.size).toBe(0);
    expect(calls.answered).toEqual([]);
  });

  test("a gate the run closed meanwhile gives the claim back and is not open", async () => {
    const { answer, claims } = setup(questionGate, {
      answer: async () => {
        throw new GateClosed("gone");
      },
    });
    expect(
      await refusal(answer(caller, "p1", "r1~g1", { reply: "Hi" })),
    ).toEqual([409, "question_not_open"]);
    expect(claims.held.size).toBe(0);
  });

  test("a delivery that may have reached the run keeps the claim", async () => {
    const { answer, claims } = setup(questionGate, {
      answer: async () => {
        throw new Error("connection reset");
      },
    });
    await expect(
      answer(caller, "p1", "r1~g1", { reply: "Hi" }),
    ).rejects.toThrow("connection reset");
    expect(claims.held.size).toBe(1);
  });

  test("a gate ref that names no gate is not found; a gate no longer open is not open", async () => {
    const { answer } = setup(questionGate);
    expect(
      await refusal(answer(caller, "p1", "not-a-ref", { reply: "Hi" })),
    ).toEqual([404, "question_not_found"]);
    expect(
      await refusal(answer(caller, "p1", "r1~other", { reply: "Hi" })),
    ).toEqual([409, "question_not_open"]);
  });
});
