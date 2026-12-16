import { describe, expect, test } from "bun:test";
import type { ProjectRead } from "@corbits-builder/plugin";
import {
  applyRoundDecisions,
  createRound,
  openRound,
  parseRounds,
  ROUNDS_VALUE,
  WORKSPACE_REVIEWERS_SETTING,
  type Round,
} from "./rounds.ts";
import signOff from "./sign-off/definition.ts";
import startRound from "./start-round/definition.ts";

function fakeProject(options: {
  values?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  now?: number;
}): ProjectRead {
  return {
    value: (name: string) => options.values?.[name] ?? null,
    setting: (key: string) => options.settings?.[key],
    facts: new Set(),
    plan: [],
    planned: [],
    now: options.now ?? Date.parse("2026-06-01T12:00:00.000Z"),
    coordinator: { working: false },
    runs: [],
    asking: [],
    plans: () => [],
  };
}

describe("stakeholder-approvals rounds", () => {
  test("createRound trims reviewer fields and initializes an open round", () => {
    const now = Date.parse("2026-06-01T12:00:00.000Z");
    const round = createRound(
      2,
      [
        {
          name: "  Dana Chen ",
          persona: " CEO ",
          email: " dana@example.invalid ",
          goal: " Check budget ",
        },
        { name: "Sam Patel", persona: "Security" },
      ],
      now,
    );

    expect(round.id).toBeTruthy();
    expect(round.packageVersion).toBe(2);
    expect(round.status).toBe("open");
    expect(round.createdAt).toBe("2026-06-01T12:00:00.000Z");
    expect(round.reviewers).toHaveLength(2);
    expect(round.reviewers[0]).toMatchObject({
      name: "Dana Chen",
      persona: "CEO",
      email: "dana@example.invalid",
      goal: "Check budget",
    });
    expect(round.reviewers[1]).toMatchObject({
      name: "Sam Patel",
      persona: "Security",
    });
    expect(round.reviewers[1]?.email).toBeUndefined();
    expect(round.reviewers[1]?.goal).toBeUndefined();
  });

  test("openRound returns the newest round only while it is open", () => {
    const olderOpen: Round = {
      id: "r1",
      packageVersion: 1,
      status: "open",
      createdAt: "2026-06-01T10:00:00.000Z",
      reviewers: [{ id: "rev-1", name: "Dana", persona: "CEO" }],
    };
    const newerOpen: Round = {
      id: "r2",
      packageVersion: 2,
      status: "open",
      createdAt: "2026-06-01T11:00:00.000Z",
      reviewers: [{ id: "rev-2", name: "Sam", persona: "CTO" }],
    };
    const newerSettled: Round = {
      ...newerOpen,
      id: "r3",
      status: "settled",
      createdAt: "2026-06-01T12:00:00.000Z",
      settledAt: "2026-06-01T12:30:00.000Z",
    };

    expect(openRound([])).toBeUndefined();
    expect(openRound([olderOpen, newerOpen])?.id).toBe("r2");
    expect(openRound([olderOpen, newerOpen, newerSettled])).toBeUndefined();
  });
});

describe("stakeholder-approvals decisions", () => {
  test("applyRoundDecisions settles on approve/skip and marks changes_requested on feedback", () => {
    const round = createRound(
      1,
      [
        { name: "Dana", persona: "CEO" },
        { name: "Sam", persona: "Security" },
      ],
      Date.parse("2026-06-01T10:00:00.000Z"),
    );
    const [dana, sam] = round.reviewers;
    if (dana === undefined || sam === undefined)
      throw new Error("expected two reviewers");
    const danaId = dana.id;
    const samId = sam.id;
    const decidedAt = "2026-06-01T14:00:00.000Z";

    const settled = applyRoundDecisions(
      [round],
      round.id,
      [
        { reviewerId: danaId, choice: "approve", notes: "Looks solid" },
        { reviewerId: samId, choice: "skip" },
      ],
      decidedAt,
    );
    expect(settled[0]?.status).toBe("settled");
    expect(settled[0]?.settledAt).toBe(decidedAt);
    expect(settled[0]?.reviewers[0]?.decision).toEqual({
      outcome: "approve",
      note: "Looks solid",
      decidedAt,
    });
    expect(settled[0]?.reviewers[1]?.decision).toBeUndefined();

    const withFeedback = applyRoundDecisions(
      [round],
      round.id,
      [
        { reviewerId: danaId, choice: "approve" },
        {
          reviewerId: samId,
          choice: "feedback",
          notes: "Tighten data retention",
        },
      ],
      decidedAt,
    );
    expect(withFeedback[0]?.status).toBe("changes_requested");
    expect(withFeedback[0]?.settledAt).toBeUndefined();
    expect(withFeedback[0]?.reviewers[1]?.decision).toEqual({
      outcome: "request_changes",
      note: "Tighten data retention",
      decidedAt,
    });
  });
});

describe("stakeholder-approvals start-round", () => {
  test("start-round task appends a new open round to stakeholder-approvals.rounds", () => {
    const existing = createRound(
      1,
      [{ name: "Alex", persona: "Legal" }],
      Date.parse("2026-06-01T09:00:00.000Z"),
    );
    const project = fakeProject({
      values: { [ROUNDS_VALUE]: [existing] },
      now: Date.parse("2026-06-01T12:00:00.000Z"),
    });

    const result = startRound.run(project, {
      packageVersion: 2,
      reviewers: [{ name: "Dana Chen", persona: "CEO" }],
    });

    expect(result.saves).toHaveLength(1);
    expect(result.saves?.[0]?.name).toBe(ROUNDS_VALUE);
    const saved = parseRounds(result.saves?.[0]?.value);
    expect(saved).toHaveLength(2);
    expect(saved[0]?.id).toBe(existing.id);
    expect(saved[1]?.packageVersion).toBe(2);
    expect(saved[1]?.status).toBe("open");
    expect(saved[1]?.reviewers[0]?.name).toBe("Dana Chen");
  });

  test("start-round is idempotent when an open round already exists for the same packageVersion", () => {
    const existing = createRound(
      2,
      [{ name: "Dana Chen", persona: "CEO" }],
      Date.parse("2026-06-01T10:00:00.000Z"),
    );
    const project = fakeProject({
      values: { [ROUNDS_VALUE]: [existing] },
      now: Date.parse("2026-06-01T12:00:00.000Z"),
    });

    const result = startRound.run(project, {
      packageVersion: 2,
      reviewers: [{ name: "Sam Patel", persona: "Security" }],
    });

    expect(result.saves).toEqual([]);
  });

  test("start-round refuses to overwrite corrupt non-null stored rounds", () => {
    const project = fakeProject({
      values: { [ROUNDS_VALUE]: { corrupt: true } },
    });

    expect(() =>
      startRound.run(project, {
        packageVersion: 1,
        reviewers: [{ name: "Dana Chen", persona: "CEO" }],
      }),
    ).toThrow("Stored approval rounds are invalid");
  });
});

describe("stakeholder-approvals sign-off", () => {
  test("sign-off fromProject reads rounds and workspaceReviewers and writes updated rounds", () => {
    const round = createRound(
      1,
      [{ name: "Dana Chen", persona: "CEO" }],
      Date.parse("2026-06-01T10:00:00.000Z"),
    );
    const workspaceReviewer = {
      id: "wr-1",
      name: "Sam Patel",
      persona: "Security",
    };
    const project = fakeProject({
      values: { [ROUNDS_VALUE]: [round] },
      settings: { [WORKSPACE_REVIEWERS_SETTING]: [workspaceReviewer] },
    });

    const prepared = signOff.fromProject?.({}, project);
    expect(prepared).toBeDefined();
    expect(prepared?.rounds).toEqual([round]);
    expect(prepared?.workspaceReviewers).toEqual([workspaceReviewer]);

    const [reviewer] = round.reviewers;
    if (reviewer === undefined) throw new Error("expected reviewer");
    const settledRounds = applyRoundDecisions(
      [round],
      round.id,
      [{ reviewerId: reviewer.id, choice: "approve" }],
      "2026-06-01T12:00:00.000Z",
    );
    const writeRounds = signOff.writes?.[ROUNDS_VALUE];
    expect(writeRounds).toBeDefined();
    expect(
      writeRounds?.({
        roundId: round.id,
        packageVersion: 1,
        reviewers: [
          {
            reviewerId: reviewer.id,
            name: "Dana Chen",
            persona: "CEO",
            choice: "approve",
          },
        ],
        rounds: settledRounds,
      }),
    ).toEqual(settledRounds);
    expect(writeRounds?.({ chose: "skip" })).toBeUndefined();
  });

  test("sign-off validate refuses no-arg re-open after settle while explicit reviewers re-open is allowed", () => {
    const settled: Round = {
      id: "r-settled",
      packageVersion: 1,
      status: "settled",
      createdAt: "2026-06-01T12:00:00.000Z",
      settledAt: "2026-06-01T12:30:00.000Z",
      reviewers: [{ id: "rev-1", name: "Dana Chen", persona: "CEO" }],
    };
    const values = { [ROUNDS_VALUE]: [settled] };

    const refused = signOff.validate?.({}, values);
    expect(refused).toHaveLength(1);
    expect(refused?.[0]?.field).toBe("reviewers");
    expect(refused?.[0]?.problem).toContain("already settled");

    expect(
      signOff.validate?.(
        { reviewers: [{ name: "Sam Patel", persona: "Security" }] },
        values,
      ),
    ).toEqual([]);
  });
});
