// Builder's vocabulary for runs: every type RunControl and the node speak.

export type RunId = string;
export type RunLabels = Readonly<Record<string, string>>;
/** The statuses a run ends in; it takes no more input in any of them. */
export type EndedStatus = "completed" | "failed" | "cancelled";
export type RunStatus = "pending" | "running" | EndedStatus;
export type Waiting = "question" | "approval" | "idle" | "starting" | "working";

/** Who a call is made as. `scope` is the labels every run it reaches must carry. */
export type Actor = {
  readonly principal: string;
  readonly scope: RunLabels;
  readonly erase?: true;
};

export type TurnBlock =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string }
  | {
      type: "tool_call";
      id: string;
      name: string;
      arguments: Record<string, unknown>;
    }
  | {
      type: "tool_result";
      callId: string;
      content: unknown;
      detail?: unknown;
      isError?: boolean;
    }
  | {
      type: "image" | "document";
      name?: string;
      mediaType: string;
      blob: string;
      size: number;
    };
export type ConversationEntry = {
  readonly seq: number;
  readonly at: string;
  readonly role: "user" | "assistant";
  readonly content: readonly TurnBlock[];
  /** For a user turn that came from a message: who sent it. */
  readonly principal?: string;
  readonly inputId?: string;
};

export type RunFailure = { readonly code: string; readonly message: string };
export type RunRecord = {
  readonly runId: RunId;
  readonly parentRunId?: RunId;
  readonly rootRunId: RunId;
  readonly directorRef: string;
  readonly status: RunStatus;
  readonly waiting: Waiting;
  readonly labels: RunLabels;
  readonly principal?: string;
  readonly startedAt: string;
  readonly endedAt?: string;
  readonly head: number;
  readonly output?: unknown;
  readonly failure?: RunFailure;
  readonly cancelReason?: string;
};
export type RunPage = {
  readonly runs: readonly RunRecord[];
  readonly cursor?: string;
};

/** A Core event in Builder's vocabulary. `kind` values are listed in map.ts and are closed. */
export type RunEvent =
  | {
      kind: "started";
      seq: number;
      at: string;
      /** The words a person's start opened the run on, which the receipt named by the run's id. */
      opening?: { inputId: string; principal: string };
    }
  | {
      kind: "message";
      seq: number;
      at: string;
      inputId: string;
      principal?: string;
      from?: string;
    }
  | { kind: "inference-issued"; seq: number; at: string; intentId: string }
  | {
      kind: "inference-settled";
      seq: number;
      at: string;
      intentId: string;
      ok: boolean;
      failure?: RunFailure;
    }
  | { kind: "turn"; seq: number; at: string; entry: ConversationEntry }
  | {
      kind: "tool-issued";
      seq: number;
      at: string;
      callId: string;
      name: string;
      arguments: Record<string, unknown>;
    }
  | {
      kind: "tool-settled";
      seq: number;
      at: string;
      callId: string;
      content: unknown;
      detail?: unknown;
      isError?: boolean;
      /** The call waits on a person: the answer to the gate it opens is its result, not `content`. */
      pending?: true;
    }
  | { kind: "gate-opened"; seq: number; at: string; gate: GateOpening }
  | {
      kind: "gate-answered";
      seq: number;
      at: string;
      gateId: string;
      principal?: string;
      decision?: "approved" | "denied";
      content?: unknown;
      reason?: string;
    }
  | {
      kind: "child-started";
      seq: number;
      at: string;
      childRunId: RunId;
      directorRef: string;
      input: unknown;
    }
  | {
      kind: "child-ended";
      seq: number;
      at: string;
      childRunId: RunId;
      status: EndedStatus;
      output?: unknown;
      failure?: RunFailure;
    }
  | { kind: "compacted"; seq: number; at: string; reason: string }
  | {
      kind: "usage";
      seq: number;
      at: string;
      source: { sourceId: string; model?: string };
      input: number;
      output: number;
      cacheRead: number;
      cacheWrite: number;
      thinking: number;
    }
  | { kind: "rested"; seq: number; at: string }
  | { kind: "timer"; seq: number; at: string; timerId: string }
  | {
      kind: "cancel-requested";
      seq: number;
      at: string;
      reason: string;
      principal?: string;
    }
  | {
      kind: "ended";
      seq: number;
      at: string;
      status: EndedStatus;
      output?: unknown;
      failure?: RunFailure;
    };

export type OpenGate = {
  readonly runId: RunId;
  readonly parentRunId?: RunId;
  readonly directorRef: string;
  readonly gateId: string;
  readonly type: "approval" | "answer";
  readonly call?: {
    id: string;
    name: string;
    arguments: Record<string, unknown>;
  };
  /** A GateRequest (schemas); opaque here. */
  readonly request?: unknown;
  readonly reason?: string;
  readonly openedAt: string;
};
/** A gate as its run's log opened it; whose run it is, the run's record says. */
export type GateOpening = Pick<
  OpenGate,
  "gateId" | "type" | "call" | "request" | "reason"
>;
export type GateRef = { readonly runId: RunId; readonly gateId: string };
export type GateAnswer =
  | { readonly decision: "approved" }
  | { readonly decision: "denied"; readonly reason?: string }
  | { readonly content: unknown };

export type Attachment = {
  readonly name: string;
  readonly mediaType: string;
  readonly bytes: Uint8Array;
};
export type SentMessage = {
  readonly content: string;
  readonly attachments?: readonly Attachment[];
  readonly from?: string;
  /** Makes the send idempotent; minted when absent. */
  readonly inputId?: string;
};
export type StartRun = {
  readonly ref: string;
  readonly labels: RunLabels;
  readonly content: string;
  /** Sent with `content` as the run's opening turn. */
  readonly attachments?: readonly Attachment[];
  /**
   * The turns the run opens on: an earlier run's `turns`, shortened by agent-runtime's
   * resumeHistory. Opaque here and put in the trigger as they are.
   */
  readonly conversation?: readonly unknown[];
  /** Makes the start idempotent. */
  readonly runId?: RunId;
};
/** A window of a run's events. `next` is the seq to read on from, absent once the log is read to its end. */
export type RunEventPage = {
  readonly events: readonly RunEvent[];
  readonly next?: number;
};

export interface RunControl {
  start(actor: Actor, run: StartRun): Promise<RunId>;
  send(
    actor: Actor,
    runId: RunId,
    message: SentMessage,
  ): Promise<{ messageId: string }>;
  cancel(actor: Actor, runId: RunId, reason: string): Promise<void>;
  status(actor: Actor, runId: RunId): Promise<RunRecord>;
  list(
    actor: Actor,
    query: { labels: RunLabels; live?: boolean; cursor?: string },
  ): Promise<RunPage>;
  changes(
    actor: Actor,
    query: { labels: RunLabels; after?: string; signal: AbortSignal },
  ): AsyncIterable<RunPage>;
  /** `limit` bounds the log entries read, of which Core's bookkeeping is not shown. */
  events(
    actor: Actor,
    runId: RunId,
    range?: { from?: number; limit?: number },
  ): Promise<RunEventPage>;
  follow(
    actor: Actor,
    runId: RunId,
    options: { from?: number; signal: AbortSignal },
  ): AsyncIterable<RunEvent>;
  conversation(actor: Actor, runId: RunId): Promise<ConversationEntry[]>;
  /**
   * The run's turns as Core keeps them, opaque here, for agent-runtime's resumeHistory to carry
   * into a new run whole: `conversation` is Builder's reading of them, and loses what it does not show.
   */
  turns(actor: Actor, runId: RunId): Promise<readonly unknown[]>;
  gates(
    actor: Actor,
    query: { runId?: RunId; labels?: RunLabels },
  ): Promise<OpenGate[]>;
  answer(actor: Actor, gate: GateRef, answer: GateAnswer): Promise<void>;
  erase(actor: Actor, labels: RunLabels): Promise<{ erased: RunId[] }>;
}

export type WorkerEndpoint = {
  readonly endpoint: string;
  readonly token: string;
  readonly fetch?: (url: string, init?: RequestInit) => Promise<Response>;
};

export interface Node extends AsyncDisposable {
  readonly control: RunControl;
  /** Serves only the executor binding (`/ports/*`, `/work/*`); anything else is 404. */
  binding(request: Request): Promise<Response>;
  /** The in-process endpoint for the embedded worker. */
  connect(): WorkerEndpoint;
  /** The executor id holding the run's lease, for the delta relay's check. */
  leaseHolder(runId: RunId): Promise<string | undefined>;
  /** The executor id a presented worker token names, or undefined. */
  workerOf(token: string): string | undefined;
}
