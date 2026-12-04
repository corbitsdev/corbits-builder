import { type } from "arktype";

const sha256 = /^[a-f0-9]{64}$/;
const nonBlank = /\S/;
const NonEmptyText = type("string > 0").and(nonBlank).atMostLength(512);
const GoalText = type("string > 0").and(nonBlank).atMostLength(2000);
const NoteText = type("string <= 20000");

export const ExpiryPreset = type("'24h' | '7d' | '30d'");
export type ExpiryPreset = typeof ExpiryPreset.infer;

export const ReviewerOutcome = type(
  "'approve' | 'request_changes' | 'comment'",
);
export type ReviewerOutcome = typeof ReviewerOutcome.infer;

export const ReviewerState = type("'sent' | 'decided' | 'expired'");
export type ReviewerState = typeof ReviewerState.infer;

export const SlideNote = type({
  "+": "reject",
  slide: "number.integer >= 1",
  text: NonEmptyText,
});
export type SlideNote = typeof SlideNote.infer;

export const ReviewerInput = type({
  "+": "reject",
  name: NonEmptyText,
  persona: NonEmptyText,
  "email?": NonEmptyText,
  "goal?": GoalText,
  "saveToWorkspace?": "boolean",
});
export type ReviewerInput = typeof ReviewerInput.infer;

export const WorkspaceReviewer = type({
  "+": "reject",
  id: NonEmptyText,
  name: NonEmptyText,
  persona: NonEmptyText,
  "email?": NonEmptyText,
  "goal?": GoalText,
});
export type WorkspaceReviewer = typeof WorkspaceReviewer.infer;

// The most reviewers one round takes.
export const MAX_ROUND_REVIEWERS = 20;

export const StartApprovalRound = type({
  "+": "reject",
  packageVersion: "number.integer > 0",
  expiry: ExpiryPreset,
  reviewers: ReviewerInput.array()
    .atLeastLength(1)
    .atMostLength(MAX_ROUND_REVIEWERS),
});
export type StartApprovalRound = typeof StartApprovalRound.infer;

export const RecordReviewerDecision = type({
  "+": "reject",
  "outcome?": ReviewerOutcome,
  "name?": NonEmptyText,
  "persona?": NonEmptyText,
  "goal?": NoteText,
  "note?": NoteText,
  "slideNotes?": SlideNote.array().atMostLength(100),
});
export type RecordReviewerDecision = typeof RecordReviewerDecision.infer;

export const ReviewerDecision = type({
  "+": "reject",
  outcome: ReviewerOutcome,
  "note?": "string",
  slideNotes: SlideNote.array(),
  decidedAt: "string > 0",
});
export type ReviewerDecision = typeof ReviewerDecision.infer;

export const ApprovalReviewer = type({
  "+": "reject",
  id: "string > 0",
  name: "string > 0",
  persona: "string > 0",
  "email?": "string > 0",
  "goal?": "string > 0",
  state: ReviewerState,
  "decision?": ReviewerDecision,
});
export type ApprovalReviewer = typeof ApprovalReviewer.infer;

export const ApprovalRoundStatus = type("'open' | 'expired' | 'settled'");
export type ApprovalRoundStatus = typeof ApprovalRoundStatus.infer;

export const TriageAction = type("'incorporate' | 'dismiss' | 'reply'");
export type TriageAction = typeof TriageAction.infer;

export const TriageItemStatus = type(
  "'pending' | 'incorporated' | 'dismissed' | 'replied'",
);
export type TriageItemStatus = typeof TriageItemStatus.infer;

export const TriageItem = type({
  "+": "reject",
  itemId: "string > 0",
  roundId: "string > 0",
  reviewerId: "string > 0",
  reviewerName: "string > 0",
  persona: "string > 0",
  "slide?": "number.integer >= 1",
  text: "string > 0",
  status: TriageItemStatus,
  "reply?": "string > 0",
});
export type TriageItem = typeof TriageItem.infer;

export const TriageDecisionInput = type({
  "+": "reject",
  action: TriageAction,
  "reply?": "string > 0",
});
export type TriageDecisionInput = typeof TriageDecisionInput.infer;

// The review plugin's setting that holds the workspace's reviewers, each new round's defaults.
export const WORKSPACE_REVIEWERS_SETTING = "reviewers";

export const ApprovalRound = type({
  "+": "reject",
  roundId: "string > 0",
  projectId: "string > 0",
  artifactId: "string > 0",
  packageVersion: "number.integer > 0",
  packageSha256: sha256,
  expiry: ExpiryPreset,
  status: ApprovalRoundStatus,
  createdAt: "string > 0",
  expiresAt: "string > 0",
  "settledAt?": "string > 0",
  reviewers: ApprovalReviewer.array(),
  triage: TriageItem.array(),
  "triggeredRunId?": "string > 0",
});
export type ApprovalRound = typeof ApprovalRound.infer;

export const ApprovalRoundList = type({
  "+": "reject",
  rounds: ApprovalRound.array(),
  // The plugin that runs rounds is on, so the person may start a new one.
  canStart: "boolean",
  "workspaceReviewers?": WorkspaceReviewer.array(),
});
export type ApprovalRoundList = typeof ApprovalRoundList.infer;
