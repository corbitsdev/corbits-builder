// The seam's Builder types, apart from index.ts so the modules that implement them read them
// without a cycle through the entry. A type the run's log carries is its module shape's inference,
// so it is declared once.
import type { PluginTool, ToolContext } from "@corbits-builder/plugin/tools";
import type {
  BoundModelShape,
  FinishCheckReportShape,
  FinishCheckRequestShape,
  SpawnRequestShape,
} from "./internal/shapes.ts";

// A module shape's inference, its fields and arrays read-only as the seam hands them to the hub.
type Frozen<T> = {
  readonly [K in keyof T]: NonNullable<T[K]> extends readonly (infer E)[]
    ? readonly E[]
    : T[K];
};

export type RunRef = {
  readonly runId: string;
  readonly parentRunId?: string;
  readonly directorRef: string;
  readonly principal?: string;
  readonly labels: Readonly<Record<string, string>>;
};
export type ToolUseContext = {
  readonly run: RunRef;
  readonly call: { readonly id: string; readonly name: string };
  readonly signal: AbortSignal;
};

export type FinishRules = {
  readonly checkBeforeDone?: boolean;
  readonly fileBeforeDone?: boolean;
  /** Names of the plugin's done checks. */
  readonly done?: readonly string[];
  /** Replies held on unfinished checks before the run ends `not-finished`: 3. */
  readonly maxHeldReplies: number;
};
export type Brakes = {
  /** Consecutive failed tool calls before the agent is shown a note: 3. */
  readonly noteAfterFailures: number;
  /** Consecutive failed tool calls before the run ends: 6. */
  readonly endAfterFailures: number;
  /** Consecutive failed checks before the agent is shown a note: 5. */
  readonly noteAfterCheckFailures: number;
  /** Consecutive failed checks before a run that can report a block ends: 8. */
  readonly endAfterCheckFailures: number;
};
export type CompactionBudget = {
  /** Turns at the end a compaction leaves whole. */
  readonly keepTurns: number;
  /** A tool result longer than this is replaced by a note when compacted or resumed. */
  readonly maxToolResultChars: number;
  /** The most turns resumeHistory carries into a new run, in whole tasks. */
  readonly resumeTurns: number;
  /** A prompt below this many tokens is not compacted for a cold cache: rewriting it costs less. */
  readonly minColdTokens: number;
};
/**
 * Templates whose `{name}` placeholders the seams fill.
 *
 * - `holds.held`: the note on a held reply; `{reasons}` (the finish checks' reasons), `{max}`,
 *   `{count}`, `{reply}`.
 * - `holds.notFinished`: the failure message when a reply is held past `maxHeldReplies`; the same
 *   placeholders.
 * - `holds.repeatedCheckFailure`: the note on a check failing again and again; `{check}`,
 *   `{count}`, `{latest}` (quoted), `{remaining}`. Without it that note is not shown.
 * - `brakes.repeatedFailure`: the note on identical failures; `{count}`, `{latest}` (quoted).
 * - `brakes.repeatedCheckFailureEnd`: the failure message when a check failing again and again
 *   ends the run and its last failure said nothing; `{check}`, `{count}`.
 * - `brakes.blockedRule`: appended to the prompt of an agent that carries `report_blocked`.
 * - `failures`: the coordinator's reply to a failure, by `Failure.code`, else `default`.
 * - `childEnded`: `lead` then the status line, and for a completed child with `presents` the
 *   `presents` line; `{runId}`, `{plugin}`, `{action}`, `{status}`, `{concept}`, `{output}`,
 *   `{reason}`, `{code}`, `{presents}`. `failedBy` holds a failed child's line by `Failure.code`,
 *   in place of `failed`, for a failure the person fixes in a way the coordinator should name.
 */
export type AgentWording = {
  readonly holds: {
    readonly held: string;
    readonly notFinished: string;
    readonly repeatedCheckFailure?: string;
  };
  /** By Failure.code, with a `default`. */
  readonly failures: Readonly<Record<string, string>>;
  readonly brakes: {
    readonly repeatedFailure: string;
    readonly repeatedCheckFailureEnd: string;
    readonly blockedRule: string;
  };
  readonly childEnded: {
    readonly lead: string;
    readonly completed: string;
    readonly failed: string;
    readonly failedBy?: Readonly<Record<string, string>>;
    readonly cancelled: string;
    readonly presents: string;
  };
};

/**
 * A Builder agent as data. How many tokens it may write, at what temperature and effort, is the
 * model binding's, decided per call, so nothing here names a model.
 */
export interface AgentDirectorSpec {
  /** From directorRef(). */
  readonly ref: string;
  readonly role: string;
  /** Prompt by variant id; "default" is required. */
  readonly prompts: Readonly<Record<string, string>>;
  /** Variant id for a served provider kind and model; pure. */
  readonly promptVariant: readonly {
    readonly kind?: string;
    readonly model?: string;
    readonly variant: string;
  }[];
  readonly tools: readonly PluginTool[];
  /** "coordinator" | "role/<role>": logical, so a model change never changes the hash. */
  readonly source: string;
  readonly conversation: "open" | "single";
  readonly toolRoundLimit: number;
  readonly finish?: FinishRules;
  readonly brakes: Brakes;
  readonly compaction: CompactionBudget;
  /** "reply" for the coordinator, which never ends by failure. */
  readonly onFailure: "reply" | "fail";
  /** True for the coordinator. */
  readonly delegates: boolean;
  readonly wording: AgentWording;
  contextOf(use: ToolUseContext): ToolContext;
}

/** Opaque: a Core director with the tools it carries. Only seam packages look inside. */
export interface AgentDirector {
  readonly ref: string;
  readonly hash: string;
}

/** A child `execute` starts; `conversation` is Core turns from resumeHistory. */
export type SpawnRequest = Frozen<typeof SpawnRequestShape.infer>;
/** What the worker must supply for the modules agent-runtime's directors carry. */
export type FinishCheckRequest = Frozen<typeof FinishCheckRequestShape.infer>;
/**
 * The finish checks' verdict. `doneChecks` are the plugin's done checks, when they ran: the run's
 * log keeps them, and its activity shows them.
 */
export type FinishCheckReport = typeof FinishCheckReportShape.infer;
/**
 * The model a run's source is bound to, as compaction and the prompt read it. `softCapTokens` is
 * the prompt size past which the agent compacts, `cacheTtlMs` how long the provider keeps a prompt
 * cached, and `routineEffort` the lower effort a checked run's routine turns ask, when the model
 * takes one below its bound effort.
 */
export type BoundModel = typeof BoundModelShape.infer;
export interface AgentAdapters {
  finishChecks(
    run: RunRef,
    request: FinishCheckRequest,
    signal: AbortSignal,
  ): Promise<FinishCheckReport>;
  boundModel(
    run: RunRef,
    source: string,
    signal: AbortSignal,
  ): Promise<BoundModel>;
}
