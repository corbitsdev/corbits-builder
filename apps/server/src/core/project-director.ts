import { joinSignedText } from "@corbits-builder/ai";
import type { WorkOrigin } from "@corbits-builder/plugin";
import {
  deliveredAnswer,
  GivenQuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import { extend, type LayerContext } from "@corbits-experimental/core";
import {
  textOf,
  type Cause,
  type Command,
  type Director,
  type Envelope,
  type InboundMessage,
  type IntentEvent,
  type ModuleIntentEvent,
  type RunState,
  type Turn,
} from "@corbits-experimental/core-protocol";
import { type } from "arktype";
import {
  activeTurnOriginsOf,
  builderModule,
  mergeOrigins,
} from "./project-module.ts";

export interface CreateProjectDirectorOptions {
  readonly ref?: string;
}

const PROJECT_LAYER_ID = "project";
const PROJECT_GATE_PREFIX = `${PROJECT_LAYER_ID}__`;
const MAX_PROMPT_BYTES = 180_000;
const ZERO_USAGE = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  thinking: 0,
} as const;
const ContextPrefixPayload = type({ contextPrefix: "string" });

function turnText(turn: Turn): string {
  return textOf(joinSignedText(turn.content));
}

function turnAppend(turn: Turn): Command {
  return { type: "append", event: { kind: "turn.appended", data: { turn } } };
}

function errorResultTurn(
  callIds: readonly string[],
  text: string,
  at: string,
): Command {
  return turnAppend({
    role: "user",
    content: callIds.map((callId) => ({
      type: "tool_result",
      callId,
      content: [{ type: "text", text }],
      isError: true,
    })),
    at,
  });
}

function restingTurn(text: string, at: string): Command {
  return turnAppend({
    role: "assistant",
    content: [{ type: "text", text }],
    at,
  });
}

function openToolCallIds(state: RunState): readonly string[] {
  const idx = state.conversation.findLastIndex(
    (e) => e.turn.role === "assistant",
  );
  const assistant = idx >= 0 ? state.conversation[idx] : undefined;
  if (!assistant) return [];
  const answered = new Set(
    state.conversation
      .slice(idx + 1)
      .flatMap((e) => e.turn.content)
      .flatMap((b) => (b.type === "tool_result" ? [b.callId] : [])),
  );
  return assistant.turn.content.flatMap((b) =>
    b.type === "tool_call" && !answered.has(b.id) ? [b.id] : [],
  );
}

function outcomeCallId(
  intent: IntentEvent | ModuleIntentEvent,
): string | undefined {
  if (
    intent.kind === "intent.tools.run" ||
    intent.kind === "intent.isolation.call"
  ) {
    return intent.data.input.call.id;
  }
  if (intent.kind === "intent.access.decide") {
    const callId = intent.data.input.context?.["callId"];
    return typeof callId === "string" ? callId : undefined;
  }
  return undefined;
}

function clampPrompt(prompt: string): string {
  if (Buffer.byteLength(prompt, "utf8") <= MAX_PROMPT_BYTES) return prompt;
  const suffix = "\n[system prompt truncated]";
  const budget = MAX_PROMPT_BYTES - Buffer.byteLength(suffix, "utf8");
  return `${new TextDecoder("utf-8").decode(Buffer.from(prompt, "utf8").subarray(0, budget))}${suffix}`;
}

function syntheticMessageCause(
  base: Envelope,
  content: string,
  original?: InboundMessage,
): Cause {
  return {
    type: "input",
    event: {
      v: base.v,
      runId: base.runId,
      seq: base.seq,
      id: base.id,
      at: base.at,
      actor: base.actor,
      ...(base.causationId !== undefined
        ? { causationId: base.causationId }
        : {}),
      kind: "input.message",
      data: {
        inputId: `project-wake-${String(base.seq)}`,
        message: original ? { ...original, content } : { content },
      },
    },
  };
}

function closeSettledOutcome(
  state: RunState,
  intent: IntentEvent | ModuleIntentEvent,
  kind: string,
  open: readonly string[],
  label: string,
  at: string,
): Command[] {
  const callId = outcomeCallId(intent);
  if (callId && open.includes(callId)) {
    return [
      errorResultTurn([callId], label, at),
      ...(open.length === 1 ? [restingTurn(label, at)] : []),
    ];
  }
  if (
    kind === "outcome.inference.complete" &&
    !state.usage.resting &&
    open.length === 0
  ) {
    return [restingTurn(label, at)];
  }
  return [];
}

/** Keeps the project run alive: strips terminal commands, closes open calls, clamps prompts, and mirrors assistant text and non-abort errors. */
function sanitizeInnerCommands(
  state: RunState,
  commands: readonly Command[],
  at: string,
): Command[] {
  const failures = commands.flatMap((c) =>
    c.type === "fail" ? [c.error] : [],
  );
  const hasFailure = failures.length > 0;
  const allAborted = hasFailure && failures.every((e) => e.code === "aborted");
  const isMaxTurns = failures.some((e) => e.code === "max-turns");
  const fallback = isMaxTurns ? "Reached turn limit." : "Turn interrupted.";

  let emittedResting = false;
  const output: Command[] = [];
  for (const cmd of commands) {
    if (cmd.type === "fail" || cmd.type === "complete") continue;
    if (
      cmd.type === "issue" &&
      cmd.port === "inference" &&
      cmd.op === "complete" &&
      typeof cmd.input.options?.systemPrompt === "string"
    ) {
      const clamped = clampPrompt(cmd.input.options.systemPrompt);
      output.push(
        clamped === cmd.input.options.systemPrompt
          ? cmd
          : {
              ...cmd,
              input: {
                ...cmd.input,
                options: { ...cmd.input.options, systemPrompt: clamped },
              },
            },
      );
      continue;
    }
    if (
      cmd.type === "append" &&
      cmd.event.kind === "turn.appended" &&
      cmd.event.data.turn.role === "assistant"
    ) {
      const turn = cmd.event.data.turn;
      const callsTools = turn.content.some((b) => b.type === "tool_call");
      const nextTurn =
        hasFailure && callsTools
          ? (() => {
              const stripped = turn.content.filter(
                (b) => b.type !== "tool_call",
              );
              return {
                ...turn,
                content: textOf(stripped)
                  ? stripped
                  : [...stripped, { type: "text" as const, text: fallback }],
              };
            })()
          : turn;
      if (!callsTools || hasFailure) emittedResting = true;
      output.push(nextTurn === turn ? cmd : turnAppend(nextTurn));
      const text = turnText(nextTurn);
      if (text && (nextTurn === turn || isMaxTurns || turnText(turn))) {
        output.push(
          builderModule.events.assistantTurnRecorded.append({ text, at }),
        );
      }
      continue;
    }
    output.push(cmd);
  }

  if (hasFailure) {
    const answered = new Set(
      output.flatMap((c) =>
        c.type === "append" && c.event.kind === "turn.appended"
          ? c.event.data.turn.content.flatMap((b) =>
              b.type === "tool_result" ? [b.callId] : [],
            )
          : [],
      ),
    );
    const stillOpen = openToolCallIds(state).filter((id) => !answered.has(id));
    if (stillOpen.length > 0) {
      const msg =
        failures.map((e) => e.message).join("; ") || "Tool call interrupted.";
      output.push(errorResultTurn(stillOpen, msg, at));
    }
    if (!emittedResting && !allAborted) {
      output.push(restingTurn(fallback, at));
      if (isMaxTurns) {
        output.push(
          builderModule.events.assistantTurnRecorded.append({
            text: fallback,
            at,
          }),
        );
      }
    }
  }

  for (const error of failures) {
    if (error.code !== "aborted") {
      output.push(
        builderModule.events.errorRecorded.append({
          code: error.code ?? "error",
          message: error.message,
          at,
        }),
      );
    }
  }
  return output;
}

function runInnerSafely(
  ctx: LayerContext,
  at: string,
  override?: Cause,
): Command[] {
  try {
    return sanitizeInnerCommands(
      ctx.state,
      override !== undefined ? ctx.inner(override) : ctx.inner(),
      at,
    );
  } catch (cause) {
    const message =
      cause instanceof Error
        ? cause.message
        : typeof cause === "string" && cause.length > 0
          ? cause
          : "Unknown coordinator error";
    const open = openToolCallIds(ctx.state);
    return [
      ...(open.length > 0
        ? [errorResultTurn(open, `Coordinator error: ${message}`, at)]
        : []),
      ...(!ctx.state.usage.resting || open.length > 0
        ? [restingTurn("Coordinator error.", at)]
        : []),
      builderModule.events.errorRecorded.append({
        code: "director-error",
        message,
        at,
      }),
    ];
  }
}

function delegateWakingTurn(
  ctx: LayerContext,
  rawText: string,
  source: "person" | "note",
  at: string,
  base: Cause & { type: "input" },
  options?: {
    original?: InboundMessage;
    contextPrefix?: string;
    origins?: readonly WorkOrigin[];
  },
): Command[] {
  const { pendingNotes } = builderModule.read(ctx.state);
  const parsed = ContextPrefixPayload(options?.original?.payload);
  const contextPrefix =
    options?.contextPrefix ??
    (parsed instanceof type.errors ? "" : parsed.contextPrefix);
  const lastPending = pendingNotes.at(-1);
  const origins =
    options?.origins !== undefined && options.origins.length > 0
      ? mergeOrigins(options.origins)
      : undefined;
  const prefix: Command[] = [
    builderModule.events.userTurnRecorded.append({
      text: rawText,
      at,
      source,
      ...(origins !== undefined ? { origins } : {}),
    }),
    ...(lastPending
      ? [
          builderModule.events.notesDelivered.append({
            count: pendingNotes.length,
            throughSeq: lastPending.seq,
            at,
          }),
        ]
      : []),
  ];
  const body = lastPending
    ? `${pendingNotes.map((n) => `[Note] ${n.text}`).join("\n")}\n\n${rawText}`
    : rawText;
  const effective =
    base.event.kind === "input.message" && !lastPending && contextPrefix === ""
      ? base
      : syntheticMessageCause(
          base.event,
          `${contextPrefix}${body}`,
          options?.original,
        );
  return [...prefix, ...runInnerSafely(ctx, at, effective)];
}

function decideOutcome(
  ctx: LayerContext,
  cause: Cause & { type: "outcome" },
  at: string,
): Command[] {
  const { event, intent } = cause;
  const { stoppedAtSeq } = builderModule.read(ctx.state);
  const open = openToolCallIds(ctx.state);
  const isToolOutcome =
    event.kind === "outcome.tools.run" ||
    event.kind === "outcome.isolation.call" ||
    event.kind === "outcome.access.decide";

  if (stoppedAtSeq > 0 && intent.seq <= stoppedAtSeq) {
    const waiting = ctx.state.conversation.some(
      (e) =>
        e.seq > stoppedAtSeq &&
        e.turn.role === "user" &&
        !e.turn.content.every((b) => b.type === "tool_result"),
    );
    const callId = outcomeCallId(intent);
    if (
      waiting &&
      callId &&
      open.includes(callId) &&
      isToolOutcome &&
      (intent.kind === "intent.tools.run" ||
        intent.kind === "intent.isolation.call" ||
        intent.kind === "intent.access.decide")
    ) {
      const error = {
        code: "aborted",
        message: "Stopped by user.",
        retryable: false,
      };
      return runInnerSafely(ctx, at, {
        type: "outcome",
        intent,
        event: {
          ...event,
          data: { ...event.data, result: { ok: false, error } },
        },
      });
    }
    if (
      waiting &&
      open.length === 0 &&
      event.kind === "outcome.inference.complete" &&
      intent.kind === "intent.inference.complete" &&
      !ctx.state.inFlight.some((p) => p.seq > stoppedAtSeq)
    ) {
      const output = {
        turn: { role: "assistant" as const, content: [], at },
        stopReason: "end" as const,
        usage: ZERO_USAGE,
      };
      return runInnerSafely(ctx, at, {
        type: "outcome",
        intent,
        event: {
          ...event,
          data: { ...event.data, result: { ok: true, output } },
        },
      });
    }
    return closeSettledOutcome(
      ctx.state,
      intent,
      event.kind,
      open,
      "Stopped by user.",
      at,
    );
  }

  if (
    !event.data.result.ok &&
    event.data.result.error.code === "interrupted" &&
    (event.kind === "outcome.inference.complete" || isToolOutcome)
  ) {
    return [
      ...closeSettledOutcome(
        ctx.state,
        intent,
        event.kind,
        open,
        "Interrupted by server restart.",
        at,
      ),
      builderModule.events.errorRecorded.append({
        code: "interrupted",
        message: event.data.result.error.message,
        at,
      }),
    ];
  }
  return runInnerSafely(ctx, at);
}

function decideInput(
  ctx: LayerContext,
  cause: Cause & { type: "input" },
  at: string,
): Command[] {
  const opened = builderModule.inputs.openQuestion.read(cause);
  if (opened) {
    const ownOrigin =
      "plugin" in opened.data.asked
        ? [
            {
              plugin: opened.data.asked.plugin,
              action: opened.data.asked.action,
            },
          ]
        : [];
    const origins = mergeOrigins(
      activeTurnOriginsOf(builderModule.read(ctx.state), ctx.state),
      opened.data.origins,
      ownOrigin,
    );
    return [
      ...ctx.state.gates
        .filter((g) => g.gateId.startsWith(PROJECT_GATE_PREFIX))
        .map((g) => ({
          type: "append" as const,
          event: { kind: "gate.cleared" as const, data: { gateId: g.gateId } },
        })),
      {
        type: "append",
        event: {
          kind: "gate.opened",
          data: {
            gateId: ctx.id(opened.data.questionId),
            type: "answer",
            request: {
              asked: opened.data.asked,
              ...(opened.data.resume ? { resume: opened.data.resume } : {}),
              ...(origins.length > 0 ? { origins } : {}),
            },
          },
        },
      },
    ];
  }

  if (builderModule.inputs.stopTurn.read(cause)) {
    return ctx.state.timers
      .filter((t) => !t.fired && t.timerId.startsWith("retry-"))
      .map((t) => ({
        type: "append" as const,
        event: { kind: "timer.cleared" as const, data: { timerId: t.timerId } },
      }));
  }

  const note = builderModule.inputs.noteRecorded.read(cause);
  if (note) {
    const { text, wakes, contextPrefix, attachments, origins } = note.data;
    if (!wakes) return [];
    return delegateWakingTurn(ctx, text, "note", at, cause, {
      ...(contextPrefix !== undefined ? { contextPrefix } : {}),
      ...(attachments !== undefined ? { original: { attachments } } : {}),
      ...(origins !== undefined ? { origins } : {}),
    });
  }
  if (cause.event.kind.startsWith("input.builder:")) return [];

  if (cause.event.kind === "input.answer" && ctx.mine !== undefined) {
    const { gateId, answer } = cause.event.data;
    if (!ctx.state.gates.some((g) => g.gateId === gateId)) return [];
    const parsed = GivenQuestionAnswer(
      typeof answer.content === "string" && answer.content.length > 0
        ? { reply: answer.content }
        : answer.content,
    );
    return [
      { type: "append", event: { kind: "gate.cleared", data: { gateId } } },
      ...(parsed instanceof type.errors
        ? []
        : [
            builderModule.events.questionAnswered.append({
              questionId: ctx.mine,
              answer: deliveredAnswer(parsed),
              at,
            }),
          ]),
    ];
  }

  if (cause.event.kind === "input.message") {
    const msg = cause.event.data.message;
    const raw =
      typeof msg.content === "string"
        ? msg.content
        : msg.payload === undefined
          ? ""
          : typeof msg.payload === "string"
            ? msg.payload
            : JSON.stringify(msg.payload);
    return delegateWakingTurn(ctx, raw, "person", at, cause, { original: msg });
  }
  return runInnerSafely(ctx, at);
}

/** Builds the outer Project Director around the coordinator agent using Core's `extend` layer. */
export function createProjectDirector(
  coordinatorAgent: Director,
  options: CreateProjectDirectorOptions = {},
): Director {
  return extend(coordinatorAgent, {
    id: PROJECT_LAYER_ID,
    ref: options.ref ?? PROJECT_LAYER_ID,
    modules: [builderModule],
    decide(ctx: LayerContext): Command[] {
      const { cause } = ctx;
      const at = cause.type === "started" ? cause.at : cause.event.at;
      if (cause.type === "started") {
        const payload = ctx.state.status.trigger?.payload;
        return payload === null || payload === undefined
          ? []
          : runInnerSafely(ctx, at);
      }
      if (cause.type === "input") return decideInput(ctx, cause, at);
      if (cause.type === "outcome") return decideOutcome(ctx, cause, at);
      return runInnerSafely(ctx, at);
    },
  });
}
