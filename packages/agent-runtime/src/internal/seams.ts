// The functions of a Builder agent's spec. Each reads only its context, so a replay or another
// worker decides exactly as the first did, and every constant comes from `ctx.config`.
import type {
  After,
  AgentContext,
  Before,
  SeamContext,
} from "@corbits-experimental/core";
import {
  refValue,
  type Cause,
  type Command,
  type InferenceOptions,
  type InputEvent,
} from "@corbits-experimental/core-protocol";
import {
  REPORT_BLOCKED_TOOL,
  RunBlock,
} from "@corbits-builder/schemas/activity";
import { DONE_CHECKS_TOOL } from "@corbits-builder/schemas/check-detail";
import { type } from "arktype";
import { compactionReason } from "./compaction-policy.ts";
import { fill, type DirectorConfig } from "./config.ts";
import { binding, delegation, supervision } from "./modules.ts";
import {
  checkFailures,
  checkPassed,
  endsInResults,
  identicalFailures,
  latestResults,
  quoteFailure,
  textOf,
} from "./turns.ts";

type Context = AgentContext<DirectorConfig>;

// Each run of the done checks is a call of its own, numbered within the run.
const DONE_CHECKS_CALL = "done-checks";

// When a cause happened: what a decision is stamped with, so a seam never reads the clock.
export function causeAt(cause: Cause): string {
  return cause.type === "started" ? cause.at : cause.event.at;
}

// The served model is read from the last reply once there is one, so a model chosen after the run
// started picks its own prompt; the provider kind only the binding knows.
export function systemPrompt(ctx: Context): string {
  const { state, config } = ctx;
  const bound = binding.read(state).bound;
  const model = state.usage.last?.source.model ?? bound?.model;
  const kind = bound?.kind;
  const variant = config.promptVariant.find(
    (entry) =>
      (entry.kind === undefined || entry.kind === kind) &&
      (entry.model === undefined || entry.model === model),
  )?.variant;
  const prompt =
    (variant === undefined ? undefined : config.prompts[variant]) ??
    config.prompts["default"] ??
    "";
  if (!config.blocks) return prompt;
  return `${prompt}\n\n${config.wording.brakes.blockedRule}`;
}

// A turn that only hands back tool results is routine work; anything else (a message, a note, a
// failed check, a held reply) needs the agent's full effort.
function routine(ctx: Context): boolean {
  const { state } = ctx;
  if (supervision.read(state).held > 0) return false;
  if (!endsInResults(state.conversation)) return false;
  return latestResults(state.conversation).every(
    ({ result }) => checkPassed(result) !== false,
  );
}

// Only a checked run has a failure to escalate on, so only it takes routine turns lower.
const checked = (config: DirectorConfig): boolean =>
  config.finish !== undefined &&
  (config.finish.checkBeforeDone || config.finish.done.length > 0);

/**
 * The options a request asks beyond the binding's: how many tokens, at what temperature and effort
 * are the call's binding's, so only a routine turn of a checked run says anything, by asking the
 * bound model's lower effort.
 */
export function inference(
  ctx: Context,
): Omit<InferenceOptions, "systemPrompt"> {
  const routineEffort = binding.read(ctx.state).bound?.routineEffort;
  if (routineEffort === undefined || !checked(ctx.config) || !routine(ctx))
    return {};
  return { effort: routineEffort };
}

// The block the agent reported among the results the next request answers.
function reportedBlock(ctx: Context): RunBlock | undefined {
  for (const { call, result } of latestResults(ctx.state.conversation)) {
    if (call?.name !== REPORT_BLOCKED_TOOL || result.isError === true) continue;
    const block = RunBlock(call.arguments);
    if (!(block instanceof type.errors)) return block;
  }
  return undefined;
}

type Brake = Pick<Before, "record" | "show" | "fail">;

function brakes(ctx: Context): Brake {
  const { state, config } = ctx;
  const { brakes: limits, wording } = config;
  const kept = supervision.read(state);
  const notes = new Set(kept.notes);
  const record: Command[] = [];
  const shown: string[] = [];
  const checkNote = wording.holds.repeatedCheckFailure;
  if (config.finish?.checkBeforeDone) {
    const streak = checkFailures(state.conversation, notes);
    if (config.blocks && streak.count >= limits.endAfterCheckFailures) {
      const message =
        streak.latest === ""
          ? fill(wording.brakes.repeatedCheckFailureEnd, {
              check: streak.check,
              count: streak.count,
            })
          : quoteFailure(streak.latest);
      return { fail: { code: "repeated-check-failures", message } };
    }
    if (
      checkNote !== undefined &&
      streak.count >= limits.noteAfterCheckFailures &&
      streak.first !== kept.notedCheckStreak
    ) {
      record.push(
        supervision.events.checkFailed.append({ streak: streak.first }),
      );
      shown.push(
        fill(checkNote, {
          check: streak.check,
          count: streak.count,
          latest: JSON.stringify(quoteFailure(streak.latest)),
          remaining: Math.max(0, limits.endAfterCheckFailures - streak.count),
        }),
      );
    }
  }
  const streak = identicalFailures(state.conversation, notes);
  // Only an agent that can report a block is ended by the brake; the coordinator only hears it.
  if (config.blocks && streak.count >= limits.endAfterFailures) {
    return {
      fail: { code: "repeated-failures", message: quoteFailure(streak.latest) },
    };
  }
  if (
    streak.count >= limits.noteAfterFailures &&
    streak.first !== kept.notedStreak
  ) {
    record.push(supervision.events.noted.append({ streak: streak.first }));
    shown.push(
      fill(wording.brakes.repeatedFailure, {
        count: streak.count,
        latest: JSON.stringify(quoteFailure(streak.latest)),
      }),
    );
  }
  if (shown.length === 0) return {};
  // The notes are shown as one turn, so that turn is the note a later reading must recognise.
  const show = shown.join("\n\n");
  record.push(supervision.events.showed.append({ note: show }));
  return { record, show };
}

// The binding is asked on the first request, and again once a reply since the last answer was
// served by another model: a model chosen mid-run brings its own window, cache and prompt.
function rebinding(ctx: Context): boolean {
  const { bound, boundAt } = binding.read(ctx.state);
  const { last, assistantTurns } = ctx.state.usage;
  if (bound === undefined) return last === undefined;
  const served = last?.source.model;
  return (
    served !== undefined &&
    served !== bound.model &&
    assistantTurns > (boundAt ?? -1)
  );
}

// Asked before every new model request: bind the model first, end a blocked run, apply the
// brakes, and compact when the cache policy says so, never twice without a reply between.
export function before(ctx: Context): Before | undefined {
  const { state, config, cause } = ctx;
  if (rebinding(ctx)) {
    const resolved = binding.ops.resolve.outcome(cause);
    if (resolved !== undefined && !resolved.ok) return { fail: resolved.error };
    return { call: binding.ops.resolve.issue({ source: config.source }) };
  }
  const bound = binding.read(state).bound;
  if (config.blocks) {
    const block = reportedBlock(ctx);
    if (block) {
      return {
        record: [supervision.events.blocked.append(block)],
        fail: { code: "blocked", message: block.reason },
      };
    }
  }
  const brake = brakes(ctx);
  if (brake.fail) return brake;
  const kept = supervision.read(state);
  const lastReply = state.conversation.findLast(
    (entry) => entry.turn.role === "assistant",
  );
  const reason =
    bound === undefined || lastReply === undefined
      ? undefined
      : compactionReason({
          usage: state.usage.last?.usage,
          bound,
          idleMs: Date.parse(causeAt(cause)) - Date.parse(lastReply.turn.at),
          minColdTokens: config.compaction.minColdTokens,
        });
  const compacting =
    reason !== undefined &&
    state.usage.assistantTurns > (kept.compactedAt ?? -1);
  if (!compacting && brake.show === undefined) return undefined;
  return {
    record: [
      ...(brake.record ?? []),
      ...(compacting ? [supervision.events.compacting.append({ reason })] : []),
    ],
    ...(brake.show === undefined ? {} : { show: brake.show }),
    ...(compacting ? { compact: reason } : {}),
  };
}

// Asked when a reply asks for no tool: the worker runs the finish checks, and the reply stands, is
// held with a note the model answers, or after too many holds ends the run as not finished.
export function after(ctx: SeamContext<DirectorConfig>): After | undefined {
  const { state, config, cause } = ctx;
  const { finish, wording } = config;
  if (finish === undefined) return undefined;
  const report = supervision.ops.finishChecks.outcome(cause);
  if (report === undefined) {
    return {
      call: supervision.ops.finishChecks.issue({
        role: config.role,
        checkBeforeDone: finish.checkBeforeDone,
        fileBeforeDone: finish.fileBeforeDone,
        done: [...finish.done],
      }),
    };
  }
  const kept = supervision.read(state);
  const ran = report.ok ? report.output.doneChecks : undefined;
  // The checks were the director's call, so the run's activity shows them as one.
  const record =
    ran === undefined
      ? []
      : [
          supervision.events.called.append({
            call: {
              id: `${DONE_CHECKS_CALL}-${String(kept.called + 1)}`,
              name: DONE_CHECKS_TOOL,
              arguments: ran.call,
            },
            result: { content: JSON.stringify(ran.result), detail: ran.result },
          }),
        ];
  // Checks that could not be run hold nothing the agent could do, so they end the run instead.
  if (!report.ok) return { record, fail: report.error };
  if (report.output.accessRefused || report.output.holds.length === 0) {
    return { record: [...record, supervision.events.accepted.append({})] };
  }
  const reasons = report.output.holds.map((hold) => hold.reason);
  const held = kept.held;
  const values = {
    reasons: reasons.join("\n\n"),
    max: finish.maxHeldReplies,
    count: held + 1,
    // A message that joined during a hold follows the reply, so the reply is the last assistant turn.
    reply: JSON.stringify(
      textOf(
        state.conversation.findLast(({ turn }) => turn.role === "assistant")
          ?.turn.content ?? [],
      ),
    ),
  };
  if (held < finish.maxHeldReplies) {
    const note = fill(wording.holds.held, values);
    return {
      record: [...record, supervision.events.held.append({ note })],
      show: note,
    };
  }
  const message = fill(wording.holds.notFinished, values);
  return { record, fail: { code: "not-finished", message } };
}

// The coordinator's view of a specialist's end: the hub's note, from the child's status and what it
// returned or why it stopped, and what the action presents to the person.
export function show(ctx: Context): string | undefined {
  const { cause, state, config } = ctx;
  if (cause.type !== "input" || cause.event.kind !== "input.childEnded") {
    return undefined;
  }
  const { childRunId, end } = (cause.event as InputEvent<"input.childEnded">)
    .data;
  const spawned = delegation.read(state)[childRunId];
  if (spawned === undefined) return undefined;
  const wording = config.wording.childEnded;
  const output = refValue(end.output);
  const values = {
    runId: childRunId,
    plugin: spawned.plugin,
    action: spawned.action.replaceAll("-", " "),
    status: end.status,
    concept: spawned.concept ?? "",
    output: typeof output === "string" ? output : JSON.stringify(output ?? ""),
    reason: end.error?.message ?? "",
    code: end.error?.code ?? "",
    presents: (spawned.presents ?? []).join(", "),
  };
  const line =
    end.status === "failed"
      ? (wording.failedBy?.[values.code] ?? wording.failed)
      : wording[end.status];
  const parts = [`${fill(wording.lead, values)}${fill(line, values)}`];
  if (end.status === "completed" && (spawned.presents ?? []).length > 0) {
    parts.push(fill(wording.presents, values));
  }
  return parts.join("\n\n");
}
