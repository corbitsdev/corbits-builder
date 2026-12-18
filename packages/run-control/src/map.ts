// Core's records in Builder's vocabulary. The `RunEvent` kinds are closed:
// started, message, inference-issued, inference-settled, turn, tool-issued,
// tool-settled, gate-opened, gate-answered, child-started, child-ended,
// compacted, usage, rested, timer, cancel-requested, ended. A module's
// `called` decision, a call the director made itself, is shown as the
// tool-issued and tool-settled of that call. Every other Core event
// (director.resolved, steps, signals, other module events, refusals,
// erasures, access decisions) is Core's bookkeeping and is not shown.

import {
  DIRECTOR_CALLED,
  readDirectorCall,
} from "@corbits-builder/schemas/check-detail";
import {
  classifyKind,
  refValue,
  type ContentBlock,
  type Event,
  type Failure,
  type OpenGate as CoreGate,
  type RunRow,
  type RunStatusView,
  type Turn,
  type WaitingOn,
} from "@corbits-experimental/core-protocol";
import type {
  ConversationEntry,
  EndedStatus,
  OpenGate,
  RunEvent,
  RunFailure,
  RunId,
  RunLabels,
  RunRecord,
  RunStatus,
  TurnBlock,
  Waiting,
} from "./types.ts";

/**
 * What a reader of one run's events carries from event to event: the
 * messages a user turn may answer to, by event id, and the call each tool
 * intent made, by intent id.
 */
export type Memory = {
  readonly messages: Map<string, Sender>;
  readonly calls: Map<string, string>;
};

/** Who wrote the input a user turn answers to: a message, or the start a person asked for. */
export type Sender = { readonly inputId?: string; readonly principal?: string };

/**
 * The sender a user turn caused by this event has. A run started for a person opens on their
 * words, so its first turn is theirs as much as a later message's; a child's opening is its
 * parent's assignment, no one's message.
 */
export function senderOf(event: Event): Sender | undefined {
  if (event.kind === "input.message") {
    const { inputId, principal } = event.data;
    return { inputId, ...(principal === undefined ? {} : { principal }) };
  }
  if (
    event.kind === "run.started" &&
    event.data.trigger.type !== "parent" &&
    event.data.principal !== undefined
  )
    return { principal: event.data.principal };
  return undefined;
}

export const newMemory = (): Memory => ({
  messages: new Map(),
  calls: new Map(),
});

/** Keeps what later events of the run refer back to: a message's sender, a tool intent's call. */
export function remember(event: Event, memory: Memory): void {
  const sender = senderOf(event);
  if (sender !== undefined) memory.messages.set(event.id, sender);
  if (event.kind === "intent.tools.run")
    memory.calls.set(event.data.intentId, event.data.input.call.id);
}

/** What a window's events refer back to before it that memory does not hold yet. */
export type Unresolved = {
  /** Causes of person-written turns: the message or start each answers. */
  readonly causes: Set<string>;
  /** Intents of failed tool outcomes, whose call only the intent names. */
  readonly intents: Set<string>;
};

/**
 * The references of `events` that neither memory nor an earlier event of theirs resolves. `seen`
 * carries the ids of events already read, for a reader that takes them one at a time.
 */
export function unresolved(
  events: readonly Event[],
  memory: Memory,
  seen: Set<string> = new Set(),
): Unresolved {
  const causes = new Set<string>();
  const intents = new Set<string>();
  const issued = new Set<string>();
  for (const event of events) {
    if (
      event.kind === "turn.appended" &&
      event.data.turn.role === "user" &&
      !event.data.turn.content.some((part) => part.type === "tool_result") &&
      event.causationId !== undefined &&
      !seen.has(event.causationId) &&
      !memory.messages.has(event.causationId)
    )
      causes.add(event.causationId);
    if (event.kind === "intent.tools.run") issued.add(event.data.intentId);
    if (
      event.kind === "outcome.tools.run" &&
      !event.data.result.ok &&
      !issued.has(event.data.intentId) &&
      !memory.calls.has(event.data.intentId)
    )
      intents.add(event.data.intentId);
    seen.add(event.id);
  }
  return { causes, intents };
}

/** A range of a run's log: `limit` events from seq `from`. */
export type ReadRange = (
  from: number,
  limit: number,
) => Promise<readonly Event[]>;

// A turn's cause is appended in the same batch as the turn, so a few events back; an intent may
// lie further, read a page at a time.
const RECALL_PAGE = 64;

/**
 * Reads the log back from before seq `before` until memory resolves everything `wanted` names,
 * so a window that opens mid-batch or mid-call still knows a turn's sender and an outcome's call.
 */
export async function recall(
  read: ReadRange,
  before: number,
  wanted: Unresolved,
  memory: Memory,
): Promise<void> {
  let end = before;
  while (end > 1 && (wanted.causes.size > 0 || wanted.intents.size > 0)) {
    const start = Math.max(1, end - RECALL_PAGE);
    for (const event of await read(start, end - start)) {
      remember(event, memory);
      wanted.causes.delete(event.id);
      if (event.kind === "intent.tools.run")
        wanted.intents.delete(event.data.intentId);
    }
    end = start;
  }
}

const NODE_LABEL = "run.";

export function builderLabels(labels: RunLabels | undefined): RunLabels {
  return Object.fromEntries(
    Object.entries(labels ?? {}).filter(
      ([name]) => !name.startsWith(NODE_LABEL),
    ),
  );
}

export function parentRunIdOf(view: RunStatusView): RunId | undefined {
  const trigger = view.trigger;
  if (trigger?.type !== "parent") return undefined;
  const payload = trigger.payload as { parentRunId?: unknown } | null;
  return typeof payload?.parentRunId === "string"
    ? payload.parentRunId
    : undefined;
}

export const failureOf = (failure: Failure): RunFailure => ({
  code: failure.code ?? "failed",
  message: failure.message,
});

function block(content: ContentBlock): TurnBlock | undefined {
  switch (content.type) {
    case "text":
      return { type: "text", text: content.text };
    case "thinking":
      return { type: "thinking", thinking: content.thinking };
    case "tool_call":
      return {
        type: "tool_call",
        id: content.id,
        name: content.name,
        arguments: content.arguments,
      };
    case "tool_result":
      return {
        type: "tool_result",
        callId: content.callId,
        content: content.content,
        ...(content.detail === undefined ? {} : { detail: content.detail }),
        ...(content.isError === undefined ? {} : { isError: content.isError }),
      };
    case "image":
    case "document": {
      // Only bytes the run holds can be shown again; a provider's file or a
      // URL is the provider's to read.
      const { source } = content;
      if (source.kind !== "blob") return undefined;
      const name = content.type === "document" ? content.title : undefined;
      return {
        type: content.type,
        mediaType: source.mediaType,
        blob: source.blob,
        size: source.size,
        ...(name === undefined ? {} : { name }),
      };
    }
    default:
      return undefined;
  }
}

/** A turn as Builder reads it; undefined for a system turn, which no person wrote or reads. */
export function conversationEntry(
  seq: number,
  turn: Turn,
  message?: Sender,
): ConversationEntry | undefined {
  if (turn.role === "system") return undefined;
  const content = turn.content.flatMap((part) => {
    const mapped = block(part);
    return mapped === undefined ? [] : [mapped];
  });
  const fromMessage = turn.role === "user" ? message : undefined;
  return {
    seq,
    at: turn.at,
    role: turn.role,
    content,
    ...(fromMessage?.principal === undefined
      ? {}
      : { principal: fromMessage.principal }),
    ...(fromMessage?.inputId === undefined
      ? {}
      : { inputId: fromMessage.inputId }),
  };
}

export function builderGate(gate: CoreGate): OpenGate {
  return {
    runId: gate.runId,
    directorRef: gate.directorRef,
    gateId: gate.gateId,
    type: gate.type,
    openedAt: gate.openedAt,
    ...(gate.parentRunId === undefined
      ? {}
      : { parentRunId: gate.parentRunId }),
    ...(gate.call === undefined ? {} : { call: gate.call }),
    ...(gate.request === undefined ? {} : { request: gate.request }),
    ...(gate.reason === undefined ? {} : { reason: gate.reason }),
  };
}

/** The status each of Core's ending events ends a run in. */
export const ENDED: Readonly<Record<string, EndedStatus>> = {
  "run.completed": "completed",
  "run.failed": "failed",
  "run.cancelled": "cancelled",
};

type MappedInput = Extract<
  Event,
  {
    kind:
      | "input.message"
      | "input.answer"
      | "input.childEnded"
      | "input.timer"
      | "input.cancel";
  }
>;

// An input, as the run took it: who sent or answered it is the node's stamp.
function mappedInput(event: MappedInput): RunEvent {
  const { seq, at } = event;
  switch (event.kind) {
    case "input.message": {
      const { inputId, principal, message } = event.data;
      return {
        kind: "message",
        seq,
        at,
        inputId,
        ...(principal === undefined ? {} : { principal }),
        ...(message.from === undefined ? {} : { from: message.from }),
      };
    }
    case "input.answer": {
      const { gateId, answer } = event.data;
      return {
        kind: "gate-answered",
        seq,
        at,
        gateId,
        ...(answer.principal === undefined
          ? {}
          : { principal: answer.principal }),
        ...(answer.decision === undefined ? {} : { decision: answer.decision }),
        ...(answer.content === undefined ? {} : { content: answer.content }),
        ...(answer.reason === undefined ? {} : { reason: answer.reason }),
      };
    }
    case "input.childEnded": {
      const { childRunId, end } = event.data;
      const output = refValue(end.output);
      return {
        kind: "child-ended",
        seq,
        at,
        childRunId,
        status: end.status,
        ...(output === undefined ? {} : { output }),
        ...(end.error === undefined ? {} : { failure: failureOf(end.error) }),
      };
    }
    case "input.timer":
      return { kind: "timer", seq, at, timerId: event.data.timerId };
    case "input.cancel": {
      const { reason, principal } = event.data;
      return {
        kind: "cancel-requested",
        seq,
        at,
        reason,
        ...(principal === undefined ? {} : { principal }),
      };
    }
  }
}

/** A module's `called` decision as its call and the call's result. */
function directorCall(event: Event): RunEvent[] {
  const of = classifyKind(event.kind);
  if (
    of.type !== "module" ||
    of.class !== "decision" ||
    of.name !== DIRECTOR_CALLED
  )
    return [];
  const called = readDirectorCall(
    "data" in event.data ? event.data.data : undefined,
  );
  if (called === undefined) return [];
  const { seq, at } = event;
  const { call, result } = called;
  return [
    {
      kind: "tool-issued",
      seq,
      at,
      callId: call.id,
      name: call.name,
      arguments: call.arguments,
    },
    { kind: "tool-settled", seq, at, callId: call.id, ...result },
  ];
}

/** One Core event as the RunEvents it shows, none for Core's bookkeeping. `rested` is decided by `restsAfter`. */
export function mappedEvent(event: Event, memory: Memory): RunEvent[] {
  remember(event, memory);
  const one = mappedKernelEvent(event, memory);
  return one === undefined ? directorCall(event) : [one];
}

function mappedKernelEvent(event: Event, memory: Memory): RunEvent | undefined {
  const { seq, at } = event;
  switch (event.kind) {
    case "input.message":
    case "input.answer":
    case "input.childEnded":
    case "input.timer":
    case "input.cancel":
      return mappedInput(event);
    case "run.started": {
      const sender = senderOf(event);
      if (sender?.principal === undefined) return { kind: "started", seq, at };
      return {
        kind: "started",
        seq,
        at,
        opening: { inputId: event.runId, principal: sender.principal },
      };
    }
    case "intent.inference.complete":
      return {
        kind: "inference-issued",
        seq,
        at,
        intentId: event.data.intentId,
      };
    case "outcome.inference.complete": {
      const { intentId, result } = event.data;
      return {
        kind: "inference-settled",
        seq,
        at,
        intentId,
        ok: result.ok,
        ...(result.ok ? {} : { failure: failureOf(result.error) }),
      };
    }
    case "turn.appended": {
      const message =
        event.causationId === undefined
          ? undefined
          : memory.messages.get(event.causationId);
      const entry = conversationEntry(seq, event.data.turn, message);
      return entry === undefined ? undefined : { kind: "turn", seq, at, entry };
    }
    case "intent.tools.run": {
      const { call } = event.data.input;
      return {
        kind: "tool-issued",
        seq,
        at,
        callId: call.id,
        name: call.name,
        arguments: call.arguments,
      };
    }
    case "outcome.tools.run": {
      const { intentId, result } = event.data;
      if (!result.ok) {
        return {
          kind: "tool-settled",
          seq,
          at,
          callId: memory.calls.get(intentId) ?? "",
          content: result.error.message,
          isError: true,
        };
      }
      const settled = result.output.result;
      return {
        kind: "tool-settled",
        seq,
        at,
        callId: settled.callId,
        content: settled.content,
        ...(settled.detail === undefined ? {} : { detail: settled.detail }),
        ...(settled.isError === undefined ? {} : { isError: settled.isError }),
        ...(settled.pending === undefined ? {} : { pending: true }),
      };
    }
    case "gate.opened": {
      const { gateId, type, call, request, reason } = event.data;
      return {
        kind: "gate-opened",
        seq,
        at,
        gate: {
          gateId,
          type,
          ...(call === undefined ? {} : { call }),
          ...(request === undefined ? {} : { request }),
          ...(reason === undefined ? {} : { reason }),
        },
      };
    }
    case "child.spawned":
      return {
        kind: "child-started",
        seq,
        at,
        childRunId: event.data.childRunId,
        directorRef: event.data.directorRef,
        input: refValue(event.data.input),
      };
    case "turn.compacted":
      return { kind: "compacted", seq, at, reason: event.data.reason };
    case "usage.recorded": {
      const { usage, source } = event.data;
      return {
        kind: "usage",
        seq,
        at,
        source: {
          sourceId: source.sourceId,
          ...(source.model === undefined ? {} : { model: source.model }),
        },
        ...usage,
      };
    }
    case "run.completed": {
      const output = refValue(event.data.output);
      return {
        kind: "ended",
        seq,
        at,
        status: "completed",
        ...(output === undefined ? {} : { output }),
      };
    }
    case "run.failed":
      return {
        kind: "ended",
        seq,
        at,
        status: "failed",
        failure: failureOf(event.data.error),
      };
    case "run.cancelled":
      return { kind: "ended", seq, at, status: "cancelled" };
    default:
      return undefined;
  }
}

/** An assistant turn that asks for no tool: the run may come to rest on it. */
export function mayRest(event: Event): boolean {
  return (
    event.kind === "turn.appended" &&
    event.data.turn.role === "assistant" &&
    !event.data.turn.content.some((part) => part.type === "tool_call")
  );
}

// What a decision on the same cause does that keeps the run from resting:
// it opens a gate, adds a turn (a held reply's note), or ends the run. An
// intent in the batch, which asks a port (the model again, a check), keeps
// it going too.
function keepsGoing(event: Event): boolean {
  return (
    event.kind === "gate.opened" ||
    event.kind === "turn.appended" ||
    ENDED[event.kind] !== undefined
  );
}

/**
 * Whether the run rested on `turn`, from the events after it: undefined
 * while every one read so far answers the same cause, since its batch may
 * go on. A batch is appended whole, so once the log has nothing after it,
 * the batch is over. Intents and inputs name no cause: an intent belongs to
 * the batch it follows, and an input, like a decision on another cause,
 * starts the next.
 */
export function restsAfter(
  turn: Event,
  later: readonly Event[],
): boolean | undefined {
  for (const event of later) {
    if (event.kind.startsWith("intent.")) return false;
    if (
      event.kind.startsWith("input.") ||
      event.causationId !== turn.causationId
    )
      return true;
    if (keepsGoing(event)) return false;
  }
  return undefined;
}

/** Pages of a run's events from a seq on, for `restsAfter` to read past a window. */
export type ReadOn = (from: number) => Promise<readonly Event[]>;

export async function rested(
  turn: Event,
  later: readonly Event[],
  readOn: ReadOn,
): Promise<boolean> {
  const known = restsAfter(turn, later);
  if (known !== undefined) return known;
  let from = (later.at(-1)?.seq ?? turn.seq) + 1;
  for (;;) {
    const page = await readOn(from);
    if (page.length === 0) return true;
    const verdict = restsAfter(turn, page);
    if (verdict !== undefined) return verdict;
    from = (page.at(-1)?.seq ?? from) + 1;
  }
}

/** A window of a run's events as RunEvents, `rested` placed after the turn it follows. */
export async function mappedEvents(
  events: readonly Event[],
  memory: Memory,
  readOn: ReadOn,
): Promise<RunEvent[]> {
  const mapped: RunEvent[] = [];
  for (const [index, event] of events.entries()) {
    mapped.push(...mappedEvent(event, memory));
    if (
      mayRest(event) &&
      (await rested(event, events.slice(index + 1), readOn))
    ) {
      mapped.push({ kind: "rested", seq: event.seq, at: event.at });
    }
  }
  return mapped;
}

function runStatus(view: RunStatusView): RunStatus {
  if (view.status !== "running") return view.status;
  // `director.resolved` is the first event an executor appends.
  return view.directorHash === undefined ? "pending" : "running";
}

function waiting(
  status: RunStatus,
  on: WaitingOn | undefined,
  ownGates: readonly ("approval" | "answer")[],
): Waiting {
  if (status === "pending") return "starting";
  if (status !== "running") return "idle";
  if (ownGates.includes("approval")) return "approval";
  if (ownGates.includes("answer")) return "question";
  switch (on) {
    // A run waiting on its child does no work of its own; the child is listed as working.
    case "message":
    case "child":
      return "idle";
    case "executor":
      return "starting";
    default:
      return "working";
  }
}

/**
 * A run as Builder lists it. `ownGates` are the types of the gates open on
 * the run itself: a run whose child asks is idle, and the child holds the gate.
 */
export function runRecord(
  row: RunRow,
  ownGates: readonly ("approval" | "answer")[],
): RunRecord {
  const runId = row.runId ?? "";
  const status = runStatus(row);
  const parentRunId = parentRunIdOf(row);
  const output = refValue(row.output);
  const cancelReason = row.cancelRequested?.reason;
  return {
    runId,
    rootRunId: row.labels?.["run.root"] ?? runId,
    directorRef: row.directorRef ?? "",
    status,
    waiting: waiting(status, row.waitingOn, ownGates),
    labels: builderLabels(row.labels),
    startedAt: row.startedAt ?? "",
    head: row.head,
    ...(parentRunId === undefined ? {} : { parentRunId }),
    ...(row.principal === undefined ? {} : { principal: row.principal }),
    ...(row.endedAt === undefined ? {} : { endedAt: row.endedAt }),
    ...(output === undefined ? {} : { output }),
    ...(row.error === undefined ? {} : { failure: failureOf(row.error) }),
    ...(cancelReason === undefined ? {} : { cancelReason }),
  };
}
