import type { InferenceDelta } from "@corbits-experimental/core-adapter-kit";
import type { InferenceDeltaSink, ModelDelta } from "./contract.ts";

// InferenceDelta is an open union: a kind added later is not shown rather than breaking the call.
function modelDelta(delta: InferenceDelta): ModelDelta | undefined {
  switch (delta.type) {
    case "text":
      return { type: "text", text: delta.text };
    case "thinking":
      return { type: "thinking", thinking: delta.thinking };
    case "tool_call":
      return {
        type: "tool_call",
        id: delta.id,
        name: delta.name,
        argumentsJson: delta.argumentsJson,
      };
    default:
      return undefined;
  }
}

export interface DeltaFrames {
  push(delta: InferenceDelta, attempt: number): void;
  /** Publishes what is still held; called before the call's outcome is answered. */
  flush(): void;
}

/**
 * The frames of one model call. A provider parses a network chunk synchronously and reports each
 * fragment of it, so the fragments of one chunk are published as one frame at the end of the
 * microtask. A new attempt flushes the old one's fragments first, so a frame never mixes attempts.
 */
export function deltaFrames(
  sink: InferenceDeltaSink,
  call: { readonly runId: string; readonly intentId: string },
): DeltaFrames {
  let ordinal = 0;
  let attempt = 0;
  let held: ModelDelta[] = [];
  let scheduled = false;
  const flush = (): void => {
    scheduled = false;
    if (held.length === 0) return;
    const deltas = held;
    held = [];
    sink.publish({ ...call, attempt, ordinal: ordinal++, deltas });
  };
  return {
    push(delta, deltaAttempt) {
      const shown = modelDelta(delta);
      if (shown === undefined) return;
      if (deltaAttempt !== attempt) {
        flush();
        attempt = deltaAttempt;
      }
      held.push(shown);
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(flush);
    },
    flush,
  };
}
