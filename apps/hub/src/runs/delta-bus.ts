import type {
  InferenceDeltaFrame,
  InferenceDeltaSink,
} from "@corbits-builder/worker-host";
import { parsedObject } from "./content.ts";
import type { LiveRunFollower } from "./live-runs.ts";

/** One model call's output so far, per (runId, intentId, attempt). */
export type LivePartial = {
  intentId: string;
  attempt: number;
  text: string;
  /** Absent until the call has sent a thinking delta, which may carry no text when encrypted. */
  thinking?: string;
  toolCalls: {
    id: string;
    name: string;
    partialArguments: string;
    complete: boolean;
  }[];
};

/** The hub's fan-out of live model output to the people streaming a run. */
export interface DeltaBus extends InferenceDeltaSink {
  /** The partials of the run's model calls whose outcome has not reached the log. */
  current(runId: string): readonly LivePartial[];
  /** Replays `current` to the listener, then gives it the whole partial on each change. */
  subscribe(
    runId: string,
    listener: (partial: LivePartial) => void,
  ): () => void;
  /** Called when the intent's outcome arrives from the log. */
  settle(runId: string, intentId: string): void;
}

// A call whose outcome never reaches a stream (no one watched it, or its worker died) is dropped
// after this long without a frame, so the bus holds only what is being streamed now.
const IDLE_MS = 10 * 60_000;
// Settled intents are remembered so a frame that arrives after its outcome, as a relayed one may, is
// dropped; the newest this many are enough for any frame still in flight.
const SETTLED_KEPT = 10_000;

// Frames of one call come in ordinal order on the embedded worker, but a relayed batch may overtake
// the one before it or be lost. Frames past a gap wait for it; past this many the gap is taken as a
// lost batch and the partial stays as it was until the call settles.
const MAX_WAITING_FRAMES = 64;

type Live = {
  partial: LivePartial;
  touched: number;
  /** The ordinal of the frame the partial takes next. */
  next: number;
  /** Frames past a gap, by ordinal. */
  waiting: Map<number, InferenceDeltaFrame>;
};

const fresh = (intentId: string, touched: number): Live => ({
  partial: {
    intentId,
    attempt: 0,
    text: "",
    toolCalls: [],
  },
  touched,
  next: 0,
  waiting: new Map(),
});

const keyOf = (runId: string, intentId: string) => `${runId}\u0000${intentId}`;

const copied = (partial: LivePartial): LivePartial => ({
  ...partial,
  toolCalls: partial.toolCalls.map((call) => ({ ...call })),
});

// A provider streams one call's arguments to their end before it opens the next call or writes
// more text, so a call whose arguments parse is complete once anything else follows it.
function closeCallsBefore(partial: LivePartial, current?: string): void {
  for (const call of partial.toolCalls)
    if (
      !call.complete &&
      call.id !== current &&
      parsedObject(call.partialArguments) !== undefined
    )
      call.complete = true;
}

function applyDeltas(partial: LivePartial, frame: InferenceDeltaFrame): void {
  for (const delta of frame.deltas) {
    switch (delta.type) {
      case "text":
        closeCallsBefore(partial);
        partial.text += delta.text;
        break;
      case "thinking":
        closeCallsBefore(partial);
        partial.thinking = (partial.thinking ?? "") + delta.thinking;
        break;
      case "tool_call": {
        closeCallsBefore(partial, delta.id);
        const call = partial.toolCalls.find((known) => known.id === delta.id);
        if (call === undefined)
          partial.toolCalls.push({
            id: delta.id,
            name: delta.name,
            partialArguments: delta.argumentsJson,
            complete: false,
          });
        else call.partialArguments += delta.argumentsJson;
        break;
      }
    }
  }
}

// A new attempt restarts the partial; a frame of an older one is dropped.
function applyFrame(held: Live, frame: InferenceDeltaFrame): void {
  if (frame.attempt < held.partial.attempt) return;
  if (frame.attempt > held.partial.attempt)
    held.partial = {
      intentId: frame.intentId,
      attempt: frame.attempt,
      text: "",
      toolCalls: [],
    };
  applyDeltas(held.partial, frame);
}

/** Takes the frame in ordinal order; true when the partial changed. */
function take(held: Live, frame: InferenceDeltaFrame): boolean {
  if (frame.ordinal < held.next) return false;
  if (held.waiting.size >= MAX_WAITING_FRAMES) return false;
  held.waiting.set(frame.ordinal, frame);
  let changed = false;
  for (
    let ready = held.waiting.get(held.next);
    ready !== undefined;
    ready = held.waiting.get(held.next)
  ) {
    held.waiting.delete(held.next);
    held.next += 1;
    applyFrame(held, ready);
    changed = true;
  }
  return changed;
}

/**
 * The bus in this hub process's memory. People stream from the hub that holds it, and an external
 * worker relays its frames here, so one process sees every frame.
 */
export function createDeltaBus(
  options: { now?: () => number; idleMs?: number } = {},
): DeltaBus {
  const now = options.now ?? Date.now;
  const idleMs = options.idleMs ?? IDLE_MS;
  const live = new Map<string, Map<string, Live>>();
  const settled = new Set<string>();
  const listeners = new Map<string, Set<(partial: LivePartial) => void>>();

  const tell = (runId: string, partial: LivePartial) => {
    for (const listener of listeners.get(runId) ?? []) {
      try {
        listener(copied(partial));
      } catch {
        // A listener's failure is its stream's; the model call must not see it.
      }
    }
  };

  const sweep = (at: number) => {
    for (const [runId, intents] of live) {
      for (const [intentId, held] of intents)
        if (at - held.touched > idleMs) intents.delete(intentId);
      if (intents.size === 0) live.delete(runId);
    }
  };

  const current = (runId: string): LivePartial[] =>
    [...(live.get(runId)?.values() ?? [])].map((held) => copied(held.partial));

  return {
    current,

    publish(frame) {
      if (settled.has(keyOf(frame.runId, frame.intentId))) return;
      const at = now();
      sweep(at);
      const intents = live.get(frame.runId) ?? new Map<string, Live>();
      live.set(frame.runId, intents);
      let held = intents.get(frame.intentId);
      // Ordinal 0 opens a call's frames: one seen again is the intent decided anew, as after its
      // worker died, so what the earlier call said is replaced.
      if (held === undefined || (frame.ordinal === 0 && held.next > 0)) {
        held = fresh(frame.intentId, at);
        intents.set(frame.intentId, held);
      }
      held.touched = at;
      if (take(held, frame)) tell(frame.runId, held.partial);
    },

    subscribe(runId, listener) {
      const set = listeners.get(runId) ?? new Set();
      listeners.set(runId, set);
      set.add(listener);
      // A stream opened mid-call shows what the model has said so far at once.
      for (const partial of current(runId)) listener(partial);
      return () => {
        set.delete(listener);
        if (set.size === 0) listeners.delete(runId);
      };
    },

    settle(runId, intentId) {
      live.get(runId)?.delete(intentId);
      if (live.get(runId)?.size === 0) live.delete(runId);
      settled.add(keyOf(runId, intentId));
      if (settled.size > SETTLED_KEPT) {
        const oldest = settled.values().next().value;
        if (oldest !== undefined) settled.delete(oldest);
      }
    },
  };
}

/**
 * Settles each model call on the bus when its outcome reaches the run's log, whether or not anyone
 * streams the run, so a stream opened later never replays a finished call as live; a run's end
 * settles what it left unfinished.
 */
export function logSettling(
  deltas: Pick<DeltaBus, "current" | "settle">,
  failed: (error: unknown, runId?: string) => void,
): LiveRunFollower {
  return {
    accept:
      async ({ runId }) =>
      (event) => {
        if (event.kind === "inference-settled")
          deltas.settle(runId, event.intentId);
        else if (event.kind === "ended")
          for (const { intentId } of deltas.current(runId))
            deltas.settle(runId, intentId);
      },
    failed,
  };
}
