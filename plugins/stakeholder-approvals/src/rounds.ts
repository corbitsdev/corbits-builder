import { type } from "arktype";
import type { Json } from "@corbits-builder/plugin";

const nonBlank = /\S/;
const NonEmptyText = type("string > 0").and(nonBlank).atMostLength(512);
const GoalText = type("string > 0").and(nonBlank).atMostLength(2000);

/** Project value holding the project's stakeholder approval rounds. */
export const ROUNDS_VALUE = "stakeholder-approvals.rounds";

/** Plugin setting holding the workspace's saved reviewers. */
export const WORKSPACE_REVIEWERS_SETTING = "reviewers";

/** The most reviewers one round takes. */
export const MAX_ROUND_REVIEWERS = 20;

const ReviewerBase = type({
  "+": "reject",
  name: NonEmptyText,
  persona: NonEmptyText,
  "email?": NonEmptyText,
  "goal?": GoalText,
});

export const ReviewerInput = ReviewerBase;
export type ReviewerInput = typeof ReviewerInput.infer;

export const ReviewersList = ReviewerInput.array()
  .atLeastLength(1)
  .atMostLength(MAX_ROUND_REVIEWERS);

export const WorkspaceReviewer = ReviewerBase.merge({
  id: NonEmptyText,
});
export type WorkspaceReviewer = typeof WorkspaceReviewer.infer;

export const Choice = type("'approve' | 'feedback' | 'skip'");
export type Choice = typeof Choice.infer;

export const ReviewerOutcome = type("'approve' | 'request_changes'");
export type ReviewerOutcome = typeof ReviewerOutcome.infer;

const ReviewerDecision = type({
  "+": "reject",
  outcome: ReviewerOutcome,
  "note?": "string",
  decidedAt: "string > 0",
});
type ReviewerDecision = typeof ReviewerDecision.infer;

export const RoundReviewer = ReviewerBase.merge({
  id: "string > 0",
  "decision?": ReviewerDecision,
});
export type RoundReviewer = typeof RoundReviewer.infer;

const RoundStatus = type("'open' | 'settled' | 'changes_requested'");

export const Round = type({
  "+": "reject",
  id: "string > 0",
  packageVersion: "number.integer > 0",
  status: RoundStatus,
  createdAt: "string > 0",
  "settledAt?": "string > 0",
  reviewers: RoundReviewer.array(),
});
export type Round = typeof Round.infer;

export const Rounds = Round.array();
const SavedReviewers = WorkspaceReviewer.array();

export function parseRounds(value: unknown): Round[] {
  const checked = Rounds(value);
  return checked instanceof type.errors ? [] : checked;
}

/** Strict reader used before writing rounds back: null or undefined is empty, corrupt stored data throws. */
export function parseStoredRounds(value: unknown): Round[] {
  if (value === undefined || value === null) return [];
  const checked = Rounds(value);
  if (checked instanceof type.errors) {
    throw new Error(`Stored approval rounds are invalid: ${checked.summary}`);
  }
  return checked;
}

export function parseWorkspaceReviewers(value: unknown): WorkspaceReviewer[] {
  const checked = SavedReviewers(value);
  return checked instanceof type.errors ? [] : checked;
}

/** The newest round by creation time, or undefined when none exist. */
export function latestRound(rounds: readonly Round[]): Round | undefined {
  return rounds.toSorted((left, right) =>
    right.createdAt.localeCompare(left.createdAt),
  )[0];
}

/** The newest round while it is open, else undefined. */
export function openRound(rounds: readonly Round[]): Round | undefined {
  const newest = latestRound(rounds);
  return newest?.status === "open" ? newest : undefined;
}

/** Creates a new open round for the given package version and reviewers. */
export function createRound(
  packageVersion: number,
  reviewers: readonly ReviewerInput[],
  now: number,
): Round {
  return {
    id: crypto.randomUUID(),
    packageVersion,
    status: "open",
    createdAt: new Date(now).toISOString(),
    reviewers: reviewers.map((reviewer) => {
      const entry: RoundReviewer = {
        id: crypto.randomUUID(),
        name: reviewer.name.trim(),
        persona: reviewer.persona.trim(),
      };
      if (reviewer.email !== undefined) entry.email = reviewer.email.trim();
      if (reviewer.goal !== undefined) entry.goal = reviewer.goal.trim();
      return entry;
    }),
  };
}

/** Applies the person's recorded decisions to an open round and settles or marks changes_requested. */
export function applyRoundDecisions(
  rounds: readonly Round[],
  roundId: string,
  decisions: readonly { reviewerId: string; choice: Choice; notes?: string }[],
  decidedAt: string,
): Round[] {
  const byReviewer = new Map(
    decisions.map((decision) => [decision.reviewerId, decision]),
  );
  const hasFeedback = decisions.some(
    (decision) => decision.choice === "feedback",
  );
  return rounds.map((round) => {
    if (round.id !== roundId) return round;
    const reviewers = round.reviewers.map((reviewer) => {
      const recorded = byReviewer.get(reviewer.id);
      if (recorded === undefined || recorded.choice === "skip") return reviewer;
      const decision: ReviewerDecision = {
        outcome: recorded.choice === "approve" ? "approve" : "request_changes",
        decidedAt,
      };
      if (recorded.notes !== undefined && recorded.notes !== "")
        decision.note = recorded.notes;
      return { ...reviewer, decision };
    });
    if (hasFeedback) {
      return {
        ...round,
        status: "changes_requested" as const,
        reviewers,
      };
    }
    return {
      ...round,
      status: "settled" as const,
      settledAt: decidedAt,
      reviewers,
    };
  });
}

/** Narrows rounds to a Json value for project value storage. */
export function roundsToJson(rounds: readonly Round[]): Json {
  return rounds as unknown as Json;
}
