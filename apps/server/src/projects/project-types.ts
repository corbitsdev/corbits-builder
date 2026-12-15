import type { CheckRecord } from "@corbits-builder/schemas/artifact";
import { type } from "arktype";

const StepMarks = {
  id: "string",
  title: "string",
  // The ready-made plan it came from; the interface groups its steps under it.
  "plan?": "string",
  "skipped?": { by: "'person' | 'coordinator'", why: "string", at: "string" },
} as const;

export const ActionStep = type({
  ...StepMarks,
  plugin: "string",
  action: "string",
  input: "Record<string, unknown>",
});
export type ActionStep = typeof ActionStep.infer;

// A step the coordinator does itself: done once a file of its kind is saved after the step was added.
export const OutcomeStep = type({
  ...StepMarks,
  kind: "string",
  added: "string",
});
export type OutcomeStep = typeof OutcomeStep.infer;

export const PlanStep = ActionStep.or(OutcomeStep);
export type PlanStep = typeof PlanStep.infer;

export const Plan = type({ steps: PlanStep.array(), updatedAt: "string" });
export type Plan = typeof Plan.infer;

export const ArtifactVersion = type({
  version: "number.integer > 0",
  sha256: "string",
  filedAt: "string",
  "writtenFor?": { step: "string", version: "number", at: "string" },
  "openQuestions?": "unknown",
  "approaches?": "unknown",
  // A version saved as a folder: its files are that version of the Files folder, not the content.
  "files?": { id: "string", version: "number.integer > 0" },
});
export type ArtifactVersion = typeof ArtifactVersion.infer;

export type Artifact = {
  artifactId: string;
  kind: string;
  title: string;
  versions: ArtifactVersion[];
  approvedVersion?: number;
  approvedAt?: string;
};

export const RunStart = type({
  runId: "string",
  plugin: "string",
  action: "string",
  workflow: "string",
  role: "string",
  "step?": "string",
  "concept?": "string",
  "record?": "unknown",
  // How long it works before it stops to say where it is.
  "minutes?": "number > 0",
  // The document kind its action files, as its input named it.
  "kind?": "string",
  // The name the coordinator gave what it files, for an agent it started with its own assignment.
  "title?": "string",
  // Its first message. A paused agent continues from this assignment and its workspace.
  "assignment?": "string",
});

export const RunEnd = type("'completed' | 'failed' | 'cancelled'");

/** A lasting preference the person stated for this project, which the coordinator and every agent follow. */
export const Rule = type({ id: "string", rule: "string", why: "string" });
export type Rule = typeof Rule.infer;

export type RunRecord = typeof RunStart.infer & {
  // A paused run stopped when its time was up, or when the server restarted, and goes on only when the
  // coordinator continues it.
  status: "running" | "paused" | typeof RunEnd.infer;
  // A finished or paused run waits for the coordinator to act on it; a running one is at work.
  state: "working" | "waiting";
  startedAt: string;
  // When its current stretch of work began: its start, or when it was last continued.
  stretchAt: string;
  pausedReason?: string;
  endedAt?: string;
  lastActivity?: string;
  lastActivityAt?: string;
  error?: string;
};

/**
 * One change to a project's records. The records are only ever these changes folded in order
 * (`fold`), so any earlier state, the plan included, can be rebuilt from the log.
 */
export const Change = type({ type: "'run.started'", run: RunStart })
  .or({ type: "'run.activity'", runId: "string", text: "string" })
  .or({ type: "'run.paused'", runId: "string", reason: "string" })
  .or({ type: "'run.continued'", runId: "string", minutes: "number > 0" })
  .or({
    type: "'run.ended'",
    runId: "string",
    status: RunEnd,
    "error?": "string",
  })
  .or({
    type: "'artifact.filed'",
    artifactId: "string",
    kind: "string",
    title: "string",
    version: ArtifactVersion,
  })
  // from: pane when approved in the document pane; screen when approved on a review screen.
  .or({
    type: "'artifact.approved'",
    artifactId: "string",
    version: "number.integer > 0",
    "from?": "'pane' | 'screen'",
  })
  // Taken out of the project, as the person takes back a file they attached; its versions stay stored.
  .or({ type: "'artifact.removed'", artifactId: "string" })
  .or({ type: "'values.saved'", values: "Record<string, unknown>" })
  .or({ type: "'plan.saved'", plan: Plan })
  .or({ type: "'following.set'", handles: "string[]" })
  .or({ type: "'rule.added'", rule: Rule })
  .or({ type: "'rule.removed'", id: "string" });
export type Change = typeof Change.infer;

export type RecordEntry = { seq: number; at: string; change: Change };

/** What the plugin host reads of a project besides its conversation. */
export type ProjectData = {
  artifacts: Artifact[];
  values: Record<string, unknown>;
  plan: Plan | null;
  following: string[];
  runs: RunRecord[];
  checks: CheckRecord[];
  rules: Rule[];
};
