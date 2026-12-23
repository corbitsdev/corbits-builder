import type { WorkOrigin } from "@corbits-builder/plugin";
import { DesignFormFactor } from "@corbits-builder/schemas/artifact";
import type {
  AskedQuestion,
  QuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import { PlanStepApproval } from "@corbits-builder/schemas/plan";
import type { ProjectRemovalBlocker } from "@corbits-builder/schemas/project";
import { type } from "arktype";
import { BlobDescriptor } from "../core/attachment.ts";

/** A question in front of the person. An execute call that opened a screen says how it resumes. */
export type Question = {
  id: string;
  asked: AskedQuestion;
  /** result: the answer is the call's result; rerun: the call runs again once answered. */
  resume?: { mode: "result" | "rerun"; call: Record<string, unknown> };
  /** Work origins inherited when the question was opened (kept distinct from active work). */
  origins?: readonly WorkOrigin[];
};

/**
 * The conversation as it happened. Projected from Core's durable project run log.
 */
export type ProjectEvent =
  | { type: "message"; from: "person" | "builder"; text: string }
  | {
      type: "note";
      text: string;
      wakes?: boolean;
      origins?: readonly WorkOrigin[];
    }
  // `of` is the input's seq; every stored event carries its own seq.
  | { type: "handled"; of: number }
  | { type: "shell"; id: string; command: string }
  | { type: "shell-done"; id: string; output: string; code: number }
  | { type: "question"; question: Question }
  | { type: "question-withdrawn"; id: string }
  | { type: "answer"; id: string; answer: QuestionAnswer }
  | { type: "removal"; step: RemovalStep }
  | { type: "error"; code?: string; text: string };

/** What happened to the removal of the project. It holds no statement, since every member reads it. */
export type RemovalStep =
  | { was: "started" }
  | { was: "action"; plugin: string; action: string }
  | { was: "checked"; outcome: RemovalOutcome; left: number }
  | { was: "cancelled" };

export type Stamped<E> = E & { seq: number; at: string };
export type Input = Stamped<
  | { type: "message"; from: "person"; text: string }
  | {
      type: "note";
      text: string;
      wakes?: boolean;
      origins?: readonly WorkOrigin[];
    }
>;
/** What watchers hear as it happens and the log never keeps. */
export type LiveEvent =
  | { type: "records.changed" }
  /** The project itself changed, such as its title or how its commands run. */
  | { type: "project.changed" }
  | { type: "plan.changed" }
  | { type: "message.run.started" }
  | { type: "message.run.ended" }
  // Everything the current inference has streamed so far, not just the latest chunk.
  | { type: "message.delta"; delta: { text?: string; thinking?: string } };
export type Heard = { kept: Stamped<ProjectEvent> } | { run: LiveEvent };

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
  "requires?": "string[]",
  "approval?": PlanStepApproval,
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
  // The name the person's file came with; its title is numbered when that name was taken.
  "attachedAs?": "string",
  // The version's bytes in the project run's blobs.
  "blob?": BlobDescriptor,
  // A saved app's bytes instead, as app-version.ts reads them.
  "app?": { listing: BlobDescriptor, "pack?": BlobDescriptor },
  // A version saved as a folder: its files are that version of the Files folder, not the content.
  // A design's names the form factors it has screens for. One without them is a web page.
  "files?": {
    id: "string",
    version: "number.integer > 0",
    "formFactors?": DesignFormFactor.array(),
  },
});
export type ArtifactVersion = typeof ArtifactVersion.infer;
export type VersionFiles = NonNullable<ArtifactVersion["files"]>;

export type Artifact = {
  artifactId: string;
  kind: string;
  title: string;
  filedSeq?: number;
  versions: ArtifactVersion[];
  approvedVersion?: number;
  approvedAt?: string;
};

type RunStart = {
  runId: string;
  plugin: string;
  action: string;
  workflow: string;
  role: string;
  step?: string;
  concept?: string;
  record?: unknown;
  // The form factors a designer was started for: none for a web page, unset when the project saved none.
  formFactors?: DesignFormFactor[];
  // How long it works before it stops to say where it is.
  minutes?: number;
  // The document kind its action files, as its input named it.
  kind?: string;
  // The name the coordinator gave what it files, for an agent it started with its own assignment.
  title?: string;
  // Its first message. A paused agent continues from this assignment and its workspace.
  assignment?: string;
};

type RunEnd = "completed" | "failed" | "cancelled";

/** A lasting preference the person stated for this project, which the coordinator and every agent follow. */
export const Rule = type({ id: "string", rule: "string", why: "string" });
export type Rule = typeof Rule.infer;

export type RunRecord = RunStart & {
  // Work origins inherited from the coordinator turn that started this agent, plus its own action.
  origins?: readonly WorkOrigin[];
  // A paused run stopped when its time was up, or when the server restarted, and goes on only when the
  // coordinator continues it.
  status: "running" | "paused" | RunEnd;
  // A finished or paused run waits for the coordinator to act on it; a running one is at work.
  state: "working" | "waiting";
  startedAt: string;
  // When its current stretch of work began: its start, or when it was last continued.
  stretchAt: string;
  // Accumulated active work time in milliseconds across completed stretches (excludes paused time).
  workedMs?: number;
  pausedReason?: string;
  endedAt?: string;
  lastActivity?: string;
  lastActivityAt?: string;
  error?: string;
};

/** What the last check of a started removal found. */
type RemovalOutcome = "ready" | "blocked";

/** The removal the person started, until it is cancelled or the project is deleted. */
export type StoredRemoval = {
  readonly startedAt: string;
  /** What the person was shown and approved. */
  readonly blockers: readonly ProjectRemovalBlocker[];
  /** The keys of the blockers whose action was handed out since the start. */
  readonly attempted: readonly string[];
  /** Null until the first check. */
  readonly outcome: RemovalOutcome | null;
};

/** One change to a project's durable Core builderModule state. */
export type Change =
  | { type: "run.started"; run: RunStart }
  | { type: "run.activity"; runId: string; text: string }
  | { type: "run.paused"; runId: string; reason: string }
  | { type: "run.continued"; runId: string; minutes: number }
  | { type: "run.ended"; runId: string; status: RunEnd; error?: string }
  | {
      type: "artifact.filed";
      artifactId: string;
      kind: string;
      title: string;
      version: ArtifactVersion;
    }
  | {
      type: "artifact.approved";
      artifactId: string;
      version: number;
      from?: "pane" | "screen";
    }
  | { type: "artifact.removed"; artifactId: string }
  | { type: "values.saved"; values: Record<string, unknown> }
  | { type: "plan.saved"; plan: Plan }
  | { type: "following.set"; handles: string[] }
  | { type: "rule.added"; rule: Rule }
  | { type: "rule.removed"; id: string }
  | { type: "app.saved" }
  | { type: "removal.started"; blockers: ProjectRemovalBlocker[] }
  | { type: "removal.action.started"; key: string }
  | {
      type: "removal.checked";
      outcome: RemovalOutcome;
      // The keys of the blockers that still stand.
      remaining: string[];
    }
  | { type: "removal.cancelled" };

/** What the plugin host reads of a project besides its conversation. */
export type ProjectData = {
  artifacts: Artifact[];
  values: Record<string, unknown>;
  plan: Plan | null;
  stepAddedSeq?: Readonly<Record<string, number>>;
  following: string[];
  runs: RunRecord[];
  rules: Rule[];
  /** When the coordinator last saved a folder project's app by hand. */
  appSavedAt?: string;
  /** The removal the person started, while it is stored. */
  removal?: StoredRemoval;
};
