import type {
  RunDiagnostics,
  RunPhase,
} from "@corbits-builder/schemas/diagnostics";
import {
  textOf,
  totalUsage,
  type Event,
  type RunState,
} from "@corbits-experimental/core-protocol";

/** A run's diagnostics as Core alone knows them; the Builder run a child works for is added above. */
export type CoreRunDiagnostics = Omit<RunDiagnostics, "agent"> & {
  readonly childKey?: string;
};

/** One shell call a run made, with how it ended, from the run's tool intents and outcomes. */
export type ShellCall = {
  readonly callId: string;
  readonly seq: number;
  readonly at: string;
  readonly command: string;
  readonly endedAt?: string;
  readonly exitCode?: number;
  readonly isError?: boolean;
  // The end of the combined output, where a failing command says why.
  readonly outputTail?: string;
  readonly failure?: string;
};

/** One model call a run made: what it spent, why it stopped, or the error it came back with. */
export type ModelTurn = {
  readonly seq: number;
  readonly at: string;
  readonly ok: boolean;
  readonly stopReason?: string;
  readonly usage?: unknown;
  readonly model?: string;
  readonly error?: { readonly code?: string; readonly message: string };
};

/** Where the run compacted its conversation, and why. */
export type Compaction = {
  readonly seq: number;
  readonly at: string;
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly compactor: string;
  readonly reason: string;
};

const OUTPUT_TAIL = 2000;
const EXIT_CODE = /^exit code (-?\d+)\n/;

function phaseOf(state: RunState): RunPhase {
  switch (state.status.status) {
    case "pending":
      return "pending";
    case "completed":
      return "done";
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "running":
      break;
  }
  if (state.gates.length > 0) return "waiting_on_gate";
  if (
    state.inFlight.some((intent) => intent.kind.startsWith("intent.inference."))
  )
    return "inferring";
  if (state.inFlight.some((intent) => intent.kind.startsWith("intent.tools.")))
    return "running_tool";
  return "idle";
}

/** Every shell call in a run's log, paired with its outcome when one came back. */
function shellCalls(events: readonly Event[]): ShellCall[] {
  const calls: ShellCall[] = [];
  const byIntent = new Map<string, number>();
  for (const event of events) {
    if (event.kind === "intent.tools.run") {
      const { call } = event.data.input;
      if (call.name !== "shell") continue;
      const command = call.arguments["command"];
      byIntent.set(event.data.intentId, calls.length);
      calls.push({
        callId: call.id,
        seq: event.seq,
        at: event.at,
        command:
          typeof command === "string" ? command : JSON.stringify(command),
      });
    } else if (event.kind === "outcome.tools.run") {
      const index = byIntent.get(event.data.intentId);
      const call = index === undefined ? undefined : calls[index];
      if (index === undefined || call === undefined) continue;
      const { result } = event.data;
      if (!result.ok) {
        calls[index] = {
          ...call,
          endedAt: event.at,
          failure: result.error.message,
        };
        continue;
      }
      const text = textOf(result.output.result.content);
      const exit = EXIT_CODE.exec(text);
      calls[index] = {
        ...call,
        endedAt: event.at,
        ...(exit?.[1] === undefined ? {} : { exitCode: Number(exit[1]) }),
        ...(result.output.result.isError === true ? { isError: true } : {}),
        outputTail: text.slice(-OUTPUT_TAIL),
      };
    }
  }
  return calls;
}

/** Every model call in a run's log. */
function modelTurns(events: readonly Event[]): ModelTurn[] {
  const turns: ModelTurn[] = [];
  for (const event of events) {
    if (event.kind !== "outcome.inference.complete") continue;
    const { result } = event.data;
    if (result.ok) {
      const { output } = result;
      turns.push({
        seq: event.seq,
        at: event.at,
        ok: true,
        stopReason: output.stopReason,
        usage: output.usage,
        ...(output.served?.model === undefined
          ? {}
          : { model: output.served.model }),
      });
    } else {
      turns.push({
        seq: event.seq,
        at: event.at,
        ok: false,
        error: {
          message: result.error.message,
          ...(result.error.code === undefined
            ? {}
            : { code: result.error.code }),
        },
      });
    }
  }
  return turns;
}

/** Every compaction in a run's log. */
function compactions(events: readonly Event[]): Compaction[] {
  return events.flatMap((event) =>
    event.kind === "turn.compacted"
      ? [
          {
            seq: event.seq,
            at: event.at,
            fromSeq: event.data.fromSeq,
            toSeq: event.data.toSeq,
            compactor: event.data.compactor,
            reason: event.data.reason,
          },
        ]
      : [],
  );
}

/** One run's whole log, as Core replays it, with what a developer reads out of it first. */
export type RunLog = {
  readonly summary: CoreRunDiagnostics;
  readonly events: readonly Event[];
  readonly shellCalls: readonly ShellCall[];
  readonly modelTurns: readonly ModelTurn[];
  readonly compactions: readonly Compaction[];
};

/** A run's log read out: its calls, turns and compactions, and the run's state at a glance. */
export function runLog(
  runId: string,
  state: RunState,
  events: readonly Event[],
): RunLog {
  const calls = shellCalls(events);
  const turns = modelTurns(events);
  const compacted = compactions(events);
  const last = events.at(-1);
  const failedTurns = turns.filter((turn) => !turn.ok);
  const lastFailed = failedTurns.at(-1);
  const lastCompaction = compacted.at(-1);
  const childKey = state.status.labels?.["childKey"];
  const summary: CoreRunDiagnostics = {
    runId,
    director: state.status.directorRef ?? "unknown",
    ...(childKey === undefined ? {} : { childKey }),
    phase: phaseOf(state),
    openGates: state.gates.map((gate) => ({
      gateId: gate.gateId,
      type: gate.type,
      openedAt: gate.openedAt,
      ...(gate.reason === undefined ? {} : { reason: gate.reason }),
    })),
    ...(last === undefined
      ? {}
      : { lastEvent: { seq: last.seq, at: last.at, kind: last.kind } }),
    inferences: turns.length,
    usage: totalUsage(state),
    compactions: compacted.length,
    ...(lastCompaction === undefined
      ? {}
      : { lastCompactionSeq: lastCompaction.seq }),
    modelErrors: failedTurns.length,
    ...(lastFailed?.error === undefined
      ? {}
      : {
          lastModelError: {
            seq: lastFailed.seq,
            at: lastFailed.at,
            ...lastFailed.error,
          },
        }),
    shellCalls: calls.length,
    failedShellCalls: calls.filter(
      (call) =>
        call.failure !== undefined ||
        call.isError === true ||
        (call.exitCode !== undefined && call.exitCode !== 0),
    ).length,
    ...(state.status.error === undefined
      ? {}
      : { error: state.status.error.message }),
  };
  return {
    summary,
    events,
    shellCalls: calls,
    modelTurns: turns,
    compactions: compacted,
  };
}
