import { type } from "arktype";
import { Choice, ReviewersList, Rounds } from "../rounds.ts";

export const Decision = type({
  "+": "reject",
  reviewerId: "string > 0",
  name: "string > 0",
  persona: "string > 0",
  choice: Choice,
  "notes?": "0 < string <= 20000",
});

// The screen signs off the newest open round, which fromProject reads from project values;
// reviewers the person named in words are picked already.
export const Input = type({ "+": "reject", "reviewers?": ReviewersList });

// The person skips sign-off, which declines the plan step it was opened for, if any. The view may
// still send a step, which the server ignores.
const Skipped = type({
  "+": "reject",
  chose: "'skip'",
  "step?": "string > 0",
});

// The reviewers picked before any package is filed; the presenter files one for them next.
const Picked = type({
  "+": "reject",
  chose: "'reviewers'",
  reviewers: ReviewersList,
});

// The round signed off, with each reviewer's decision and notes, plus the updated rounds snapshot
// written to stakeholder-approvals.rounds.
const Recorded = type({
  "+": "reject",
  roundId: "string > 0",
  packageVersion: "number.integer > 0",
  reviewers: Decision.array().atLeastLength(1),
  "rounds?": Rounds,
});

export const Output = Skipped.or(Picked).or(Recorded);
