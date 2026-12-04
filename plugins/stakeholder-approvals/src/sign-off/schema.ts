import {
  MAX_ROUND_REVIEWERS,
  ReviewerInput,
} from "@corbits-builder/schemas/approval-round";
import { type } from "arktype";

// What the person heard back from one reviewer; a skip records nothing on the round.
export const Choice = type("'approve' | 'feedback' | 'skip'");

export const Decision = type({
  "+": "reject",
  reviewerId: "string > 0",
  name: "string > 0",
  persona: "string > 0",
  choice: Choice,
  "notes?": "0 < string <= 20000",
});

// The reviewers a person picks for a round; at most a round's worth.
const Reviewers = ReviewerInput.array()
  .atLeastLength(1)
  .atMostLength(MAX_ROUND_REVIEWERS);

// The screen signs off the newest open round, which it reads itself; reviewers the person named
// in words are picked already.
export const Input = type({ "+": "reject", "reviewers?": Reviewers });

// The person skips sign-off, which declines the plan step it was opened for, if any. The view may
// still send a step, which the hub ignores.
export const Skipped = type({
  "+": "reject",
  chose: "'skip'",
  "step?": "string > 0",
});

// The reviewers picked before any package is filed; the presenter files one for them next.
export const Picked = type({
  "+": "reject",
  chose: "'reviewers'",
  reviewers: Reviewers,
});

// The round signed off, with each reviewer's decision and notes.
export const Recorded = type({
  "+": "reject",
  roundId: "string > 0",
  packageVersion: "number.integer > 0",
  reviewers: Decision.array().atLeastLength(1),
});

export const Output = Skipped.or(Picked).or(Recorded);
