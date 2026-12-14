// The loop every kind shares: retry transient failures, draw a degenerate or cut-off reply again,
// and answer with the served source or a final ModelFailureCode.
import type { Fetch } from "@corbits-experimental/core-adapter-kit";
import {
  aborted,
  type PortResult,
  type Turn,
} from "@corbits-experimental/core-protocol";
import { runAttempt, type AttemptOutcome } from "./attempt.ts";
import { finalFailure, modelFailure } from "./failure.ts";
import type { ProviderBinding, Provider } from "./types.ts";
import { judgeReply } from "./repetition.ts";
import { withRetry } from "./retry.ts";
import type { Input, Output, WireCall } from "./wire.ts";

const VERDICT_MESSAGES = {
  "degenerate-turn": "the model's replies kept repeating one passage",
  "cut-off-turn":
    "the model's replies kept ending before they said or did anything",
} as const;

const isResults = (turn: Turn): boolean =>
  turn.role === "user" &&
  turn.content.length > 0 &&
  turn.content.every((block) => block.type === "tool_result");

/**
 * The turns with each call's results directly after the turn that made it. While a call waits on a
 * gate the run still takes a message or a child's end, so its log may read call, user text,
 * result; Anthropic, Chat Completions and Gemini refuse a call not answered by the next turn. The
 * order is a function of the log alone, so every request of a run sends the same prefix.
 */
function answeredInOrder(turns: readonly Turn[]): Turn[] {
  const resultsOf = new Map<string, Turn>();
  for (const turn of turns) {
    if (!isResults(turn)) continue;
    for (const block of turn.content)
      if (block.type === "tool_result") resultsOf.set(block.callId, turn);
  }
  const placed = new Set<Turn>();
  const out: Turn[] = [];
  const place = (turn: Turn): void => {
    if (placed.has(turn)) return;
    placed.add(turn);
    out.push(turn);
  };
  for (const turn of turns) {
    place(turn);
    if (turn.role !== "assistant") continue;
    for (const block of turn.content) {
      const results =
        block.type === "tool_call" ? resultsOf.get(block.id) : undefined;
      if (results !== undefined) place(results);
    }
  }
  return out;
}

// The bound model, not the source's, is the one asked: sources are logical, and a binding names
// the model a role runs on at call time, with the output cap, temperature and effort it takes. An
// agent's effort marks a routine turn, which takes the binding's lower effort; the binding, not the
// value, says what is sent, so a model changed since the agent last read its binding is sent its
// own. A thinking budget is never sent: effort sets how much a model reasons.
function bound(input: Input, binding: ProviderBinding): Input {
  const { systemPrompt, effort: asked } = input.options ?? {};
  const effort =
    asked === undefined
      ? binding.effort
      : (binding.routineEffort ?? binding.effort);
  return {
    ...input,
    turns: answeredInOrder(input.turns),
    source: { ...input.source, model: binding.model },
    options: {
      maxTokens: binding.limits.maxOutputTokens,
      ...(binding.temperature === undefined
        ? {}
        : { temperature: binding.temperature }),
      ...(effort === undefined ? {} : { effort }),
      ...(systemPrompt === undefined ? {} : { systemPrompt }),
    },
  };
}

export function sampledProvider(
  binding: ProviderBinding,
  wire: WireCall,
  fetch: Fetch = (url, init) => globalThis.fetch(url, init),
): Provider {
  return {
    async complete(input, context, signal, onDelta) {
      const request = bound(input, binding);
      let attempt = 0;
      const next = (resample: number): Promise<AttemptOutcome> => {
        const ordinal = attempt;
        attempt += 1;
        return runAttempt({
          wire,
          input: request,
          context,
          signal,
          fetch,
          timeouts: binding.timeouts,
          resample,
          emit: (delta) => {
            onDelta(delta, ordinal);
          },
        });
      };
      for (let resample = 0; ; resample += 1) {
        const outcome = await withRetry(binding.retry, signal, () =>
          next(resample),
        );
        if (signal.aborted) return aborted();
        const verdict = verdictOf(outcome, binding, input.source.sourceId);
        if (verdict.kind === "final") return verdict.result;
        if (resample >= binding.resample.attempts) {
          const message = VERDICT_MESSAGES[verdict.code];
          return { ok: false, error: modelFailure(verdict.code, message) };
        }
      }
    },
  };
}

type Verdict =
  | { readonly kind: "final"; readonly result: PortResult<Output> }
  | {
      readonly kind: "again";
      readonly code: "degenerate-turn" | "cut-off-turn";
    };

function verdictOf(
  outcome: AttemptOutcome,
  binding: ProviderBinding,
  sourceId: string,
): Verdict {
  switch (outcome.kind) {
    case "aborted":
      return { kind: "final", result: { ok: false, error: outcome.error } };
    case "failure":
      return {
        kind: "final",
        result: { ok: false, error: finalFailure(outcome.error) },
      };
    case "timeout": {
      const ms =
        outcome.which === "total"
          ? binding.timeouts.totalMs
          : binding.timeouts.inactivityMs;
      const message =
        outcome.which === "total"
          ? `${binding.kind} call exceeded its total timeout (${String(ms)} ms)`
          : `${binding.kind} call exceeded its inactivity timeout (${String(ms)} ms with nothing from the provider)`;
      return {
        kind: "final",
        result: { ok: false, error: modelFailure("model-timeout", message) },
      };
    }
    case "repetition":
      return { kind: "again", code: "degenerate-turn" };
    case "output": {
      const judged = judgeReply(
        outcome.output.turn,
        binding.resample.repetitionRatio,
      );
      if (judged !== "ok") return { kind: "again", code: judged };
      const served = { sourceId, model: binding.model };
      return {
        kind: "final",
        result: { ok: true, output: { ...outcome.output, served } },
      };
    }
  }
}
