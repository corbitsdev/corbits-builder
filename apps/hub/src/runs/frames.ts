import type { RunEvent } from "@corbits-builder/run-control";
import { DONE_CHECKS_TOOL } from "@corbits-builder/schemas/check-detail";
import type { LivePartial } from "./delta-bus.ts";
import { parsedObject, resultText } from "./content.ts";
import { wireToolName } from "./tool-names.ts";

/** One `run` frame of the stream: `seq` is Core's for a frame from the log, absent for live text. */
export type RunFrame = {
  readonly type: string;
  readonly seq?: number;
  readonly data: Record<string, unknown>;
};

/** One SSE message of the stream. `id` is set for what the log holds, for `Last-Event-ID`. */
export type StreamMessage =
  | { readonly event: "run"; readonly frame: RunFrame; readonly id?: string }
  | {
      readonly event: "mail";
      readonly data: { id: string; direction: "inbound" };
    };

type Shown = {
  text: string;
  thinking?: string;
  toolCalls: { id: string; name: string; partialArguments: string }[];
};

// The web reads a `thinking` key as the model reasoning, so it is sent only once thinking arrived.
const shown = (partial: LivePartial): Shown => ({
  text: partial.text,
  ...(partial.thinking === undefined ? {} : { thinking: partial.thinking }),
  toolCalls: partial.toolCalls.map(({ id, name, partialArguments }) => ({
    id,
    name: wireToolName(name),
    partialArguments,
  })),
});

const logged = (frame: RunFrame & { seq: number }): StreamMessage => ({
  event: "run",
  frame,
  id: String(frame.seq),
});
const live = (frame: RunFrame): StreamMessage => ({ event: "run", frame });

/**
 * The frames of one stream of run `runId`, from the run's log and the delta bus. It holds what one
 * reader needs to keep the two in step: which model calls it has opened, the last partial of each,
 * the calls whose end it has sent, a settled call waiting on its turn, and whether the last thing
 * it sent ended the message run.
 */
export function createRunFrames(runId: string) {
  const opened = new Set<string>();
  const lastShown = new Map<string, { attempt: number; shown: Shown }>();
  const ended = new Map<string, Set<string>>();
  // The done checks' calls in flight. A result's detail is the runtime's (a delegation's carries
  // whole conversations), so only theirs, the record of what each check came to, is sent.
  const doneChecks = new Set<string>();
  let settling: string | undefined;
  // The web follows a run by its message runs: each opens with message.run.started and closes with
  // message.run.ended, which the run's end sends too unless the reader already has it.
  let closed = false;
  const track = (messages: StreamMessage[]): StreamMessage[] => {
    for (const message of messages)
      if (message.event === "run")
        closed = message.frame.type === "message.run.ended";
    return messages;
  };
  const messageRunEnded = (seq: number, status: string): StreamMessage =>
    logged({ type: "message.run.ended", seq, data: { status } });

  const endedOf = (intentId: string) => {
    const set = ended.get(intentId) ?? new Set<string>();
    ended.set(intentId, set);
    return set;
  };

  const forget = (intentId: string) => {
    lastShown.delete(intentId);
    ended.delete(intentId);
    opened.delete(intentId);
  };

  // The settled call's done frame, once its turn has had the chance to close its calls.
  const done = (seq: number): StreamMessage[] => {
    if (settling === undefined) return [];
    forget(settling);
    settling = undefined;
    return [logged({ type: "inference.done", seq, data: {} })];
  };

  function fromEvent(event: RunEvent): StreamMessage[] {
    return track(framesOf(event));
  }

  function framesOf(event: RunEvent): StreamMessage[] {
    const { seq } = event;
    if (event.kind === "usage") return [];
    if (event.kind === "turn" && event.entry.role === "assistant") {
      if (settling === undefined) return [];
      const closed = endedOf(settling);
      const ends = event.entry.content.flatMap((block) => {
        if (block.type !== "tool_call" || closed.has(block.id)) return [];
        closed.add(block.id);
        return [
          logged({
            type: "inference.tool_call.end",
            seq,
            data: {
              callId: block.id,
              name: wireToolName(block.name),
              arguments: block.arguments,
            },
          }),
        ];
      });
      return [...ends, ...done(seq)];
    }
    const before = done(seq);
    const received = (inputId: string): StreamMessage[] => [
      ...before,
      { event: "mail", data: { id: inputId, direction: "inbound" } },
      logged({
        type: "message.run.started",
        seq,
        data: { messageId: inputId, receivedAt: Date.parse(event.at) },
      }),
    ];
    switch (event.kind) {
      case "message":
        return received(event.inputId);
      // A run no person started, such as a specialist on its assignment, opens a message run too.
      case "started":
        return event.opening === undefined
          ? [
              ...before,
              logged({
                type: "message.run.started",
                seq,
                data: { messageId: runId, receivedAt: Date.parse(event.at) },
              }),
            ]
          : received(event.opening.inputId);
      // An answer or a child's end that wakes a run whose message run closed opens the next one.
      case "gate-answered":
      case "child-ended":
        if (!closed) return before;
        return [
          ...before,
          logged({
            type: "message.run.started",
            seq,
            data: {
              messageId:
                event.kind === "gate-answered"
                  ? event.gateId
                  : event.childRunId,
              receivedAt: Date.parse(event.at),
            },
          }),
        ];
      case "inference-issued":
        if (opened.has(event.intentId)) return before;
        opened.add(event.intentId);
        return [...before, logged({ type: "inference.start", seq, data: {} })];
      case "inference-settled":
        if (event.ok) {
          settling = event.intentId;
          return before;
        }
        forget(event.intentId);
        return [
          ...before,
          logged({
            type: "inference.error",
            seq,
            data: { error: event.failure ?? { code: "failed", message: "" } },
          }),
        ];
      case "tool-issued":
        if (event.name === DONE_CHECKS_TOOL) doneChecks.add(event.callId);
        return before;
      case "tool-settled": {
        // A call waiting on a person has no result yet; the answer reaches the model, not the web.
        if (event.pending === true) return before;
        const record = doneChecks.delete(event.callId)
          ? { detail: event.detail }
          : {};
        return [
          ...before,
          logged({
            type: "tool.done",
            seq,
            data: {
              result: {
                callId: event.callId,
                content: resultText(event.content),
                ...record,
                ...(event.isError === true ? { isError: true } : {}),
              },
            },
          }),
        ];
      }
      case "rested":
        return [...before, messageRunEnded(seq, "completed")];
      case "gate-opened":
        if (event.gate.type !== "answer") return before;
        return [...before, messageRunEnded(seq, "completed")];
      case "ended":
        if (event.status === "failed")
          return [
            ...before,
            logged({
              type: "reactor.error",
              seq,
              data: { error: event.failure?.message ?? "", fatal: true },
            }),
            messageRunEnded(seq, "failed"),
          ];
        return closed && before.length === 0
          ? []
          : [...before, messageRunEnded(seq, event.status)];
      default:
        return before;
    }
  }

  function fromPartial(partial: LivePartial): StreamMessage[] {
    return track(partialFrames(partial));
  }

  function partialFrames(partial: LivePartial): StreamMessage[] {
    const messages: StreamMessage[] = [];
    const { intentId } = partial;
    const previous = lastShown.get(intentId);
    // A delta can reach the bus before the stream reads the call's intent from the log; a new
    // attempt restarts the partial, so it opens the call afresh.
    if (
      !opened.has(intentId) ||
      (previous !== undefined && previous.attempt !== partial.attempt)
    ) {
      opened.add(intentId);
      ended.delete(intentId);
      messages.push(live({ type: "inference.start", data: {} }));
    }
    const now = shown(partial);
    const before =
      previous?.attempt === partial.attempt ? previous.shown : undefined;
    lastShown.set(intentId, { attempt: partial.attempt, shown: now });
    let type: string | undefined;
    if (now.text !== (before?.text ?? "")) type = "inference.text.delta";
    else if (now.thinking !== before?.thinking)
      type = "inference.thinking.delta";
    else if (
      JSON.stringify(now.toolCalls) !== JSON.stringify(before?.toolCalls ?? [])
    )
      type = "inference.tool_call.delta";
    if (type !== undefined)
      messages.push(live({ type, data: { partial: now } }));
    const closed = endedOf(intentId);
    for (const call of partial.toolCalls) {
      if (!call.complete || closed.has(call.id)) continue;
      closed.add(call.id);
      messages.push(
        live({
          type: "inference.tool_call.end",
          data: {
            callId: call.id,
            name: wireToolName(call.name),
            arguments: parsedObject(call.partialArguments) ?? {},
            partial: now,
          },
        }),
      );
    }
    return messages;
  }

  return { fromEvent, fromPartial };
}
