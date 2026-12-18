import type { RunEvent } from "@corbits-builder/run-control";
import {
  ATTR_GEN_AI_OPERATION_NAME,
  ATTR_GEN_AI_OUTPUT_MESSAGES,
  ATTR_GEN_AI_PROVIDER_NAME,
  ATTR_GEN_AI_REQUEST_MODEL,
  ATTR_GEN_AI_RESPONSE_MODEL,
  ATTR_GEN_AI_TOOL_CALL_ARGUMENTS,
  ATTR_GEN_AI_TOOL_CALL_ID,
  ATTR_GEN_AI_TOOL_CALL_RESULT,
  ATTR_GEN_AI_TOOL_NAME,
  ATTR_GEN_AI_USAGE_CACHE_CREATION_INPUT_TOKENS,
  ATTR_GEN_AI_USAGE_CACHE_READ_INPUT_TOKENS,
  ATTR_GEN_AI_USAGE_INPUT_TOKENS,
  ATTR_GEN_AI_USAGE_OUTPUT_TOKENS,
  ATTR_SESSION_ID,
} from "@opentelemetry/semantic-conventions/incubating";

/** What is known of a run for its spans, from its record. */
export type RunContext = {
  tenantId?: string | undefined;
  projectId?: string | undefined;
  role?: string | undefined;
};

export type FinishedSpan = {
  traceKey: string;
  name: string;
  kind: "turn" | "model" | "tool";
  parentKey?: string;
  key: string;
  startTime: number;
  endTime: number;
  attributes: Record<string, string | number | boolean>;
  error?: string;
};

const MAX_RUNS = 1000;
const UNFINISHED = "Turn ended before work completed";

function runAttributes(
  runId: string,
  context: RunContext,
): FinishedSpan["attributes"] {
  const attributes: FinishedSpan["attributes"] = { "corbits.run.id": runId };
  if (context.tenantId !== undefined)
    attributes["corbits.tenant.id"] = context.tenantId;
  if (context.projectId !== undefined) {
    attributes[ATTR_SESSION_ID] = context.projectId;
    attributes["corbits.project.id"] = context.projectId;
  }
  if (context.role !== undefined)
    attributes["corbits.agent.role"] = context.role;
  return attributes;
}

type Turn = {
  turn: FinishedSpan;
  open: Map<string, FinishedSpan>;
  // A model call's usage and reply are recorded just after its outcome, so its span waits for them.
  settling: FinishedSpan | undefined;
};

// An input wakes the run: the turn is the work it does until it rests, waits on the person or ends.
const WAKES: ReadonlySet<RunEvent["kind"]> = new Set([
  "started",
  "message",
  "gate-answered",
  "child-ended",
  "timer",
]);

function outputMessages(event: Extract<RunEvent, { kind: "turn" }>): string {
  return JSON.stringify([
    {
      role: "assistant",
      parts: event.entry.content.flatMap((block): Record<string, unknown>[] => {
        switch (block.type) {
          case "text":
            return [{ type: "text", content: block.text }];
          case "thinking":
            return [{ type: "reasoning", content: block.thinking }];
          case "tool_call":
            return [
              {
                type: "tool_call",
                id: block.id,
                name: block.name,
                arguments: block.arguments,
              },
            ];
          default:
            return [];
        }
      }),
    },
  ]);
}

/** GenAI spans from a run's events: a turn per wake, a model span per call, a tool span per call. */
export function createRunSpans(options: { captureContent: boolean }) {
  const runs = new Map<string, Turn>();

  const flush = (state: Turn): FinishedSpan[] => {
    const settled = state.settling;
    state.settling = undefined;
    return settled === undefined ? [] : [settled];
  };

  const close = (runId: string, at: number, error?: string): FinishedSpan[] => {
    const state = runs.get(runId);
    if (state === undefined) return [];
    runs.delete(runId);
    const spans = flush(state);
    for (const span of state.open.values()) {
      span.endTime = at;
      span.error = error ?? UNFINISHED;
      spans.push(span);
    }
    state.turn.endTime = at;
    if (error !== undefined) state.turn.error = error;
    else if (state.open.size > 0) state.turn.error = UNFINISHED;
    spans.push(state.turn);
    return spans;
  };

  const child = (
    state: Turn,
    runId: string,
    context: RunContext,
    span: Pick<FinishedSpan, "name" | "kind" | "key">,
    at: number,
  ): FinishedSpan => ({
    ...span,
    traceKey: state.turn.traceKey,
    parentKey: state.turn.key,
    startTime: at,
    endTime: at,
    attributes: runAttributes(runId, context),
  });

  return {
    shutdown(at: number): FinishedSpan[] {
      return [...runs.keys()].flatMap((runId) =>
        close(runId, at, "Hub shut down before turn completed"),
      );
    },

    accept(
      runId: string,
      context: RunContext,
      event: RunEvent,
    ): FinishedSpan[] {
      const at = Date.parse(event.at);
      let state = runs.get(runId);
      const spans: FinishedSpan[] = [];
      if (state === undefined) {
        if (!WAKES.has(event.kind)) return [];
        state = {
          turn: {
            traceKey: `${runId}:${String(event.seq)}`,
            name: "agent turn",
            kind: "turn",
            key: "turn",
            startTime: at,
            endTime: at,
            attributes: runAttributes(runId, context),
          },
          open: new Map(),
          settling: undefined,
        };
        runs.set(runId, state);
        if (runs.size > MAX_RUNS) {
          const oldest = runs.keys().next().value;
          if (oldest !== undefined)
            spans.push(...close(oldest, at, "Turn evicted before completion"));
        }
      }
      if (event.kind === "usage" && state.settling !== undefined) {
        const model = state.settling;
        if (event.source.model !== undefined) {
          model.name = `chat ${event.source.model}`;
          model.attributes[ATTR_GEN_AI_REQUEST_MODEL] = event.source.model;
          model.attributes[ATTR_GEN_AI_RESPONSE_MODEL] = event.source.model;
        }
        model.attributes[ATTR_GEN_AI_PROVIDER_NAME] = event.source.sourceId;
        // Core counts cached tokens apart from input; the convention counts them in it.
        model.attributes[ATTR_GEN_AI_USAGE_INPUT_TOKENS] =
          event.input + event.cacheRead + event.cacheWrite;
        model.attributes[ATTR_GEN_AI_USAGE_CACHE_READ_INPUT_TOKENS] =
          event.cacheRead;
        model.attributes[ATTR_GEN_AI_USAGE_CACHE_CREATION_INPUT_TOKENS] =
          event.cacheWrite;
        model.attributes[ATTR_GEN_AI_USAGE_OUTPUT_TOKENS] = event.output;
        return spans;
      }
      if (event.kind === "turn" && state.settling !== undefined) {
        if (options.captureContent && event.entry.role === "assistant")
          state.settling.attributes[ATTR_GEN_AI_OUTPUT_MESSAGES] =
            outputMessages(event);
        return spans;
      }
      spans.push(...flush(state));
      switch (event.kind) {
        case "inference-issued": {
          const model = child(
            state,
            runId,
            context,
            { name: "chat", kind: "model", key: `model:${event.intentId}` },
            at,
          );
          model.attributes[ATTR_GEN_AI_OPERATION_NAME] = "chat";
          state.open.set(model.key, model);
          break;
        }
        case "inference-settled": {
          const model = state.open.get(`model:${event.intentId}`);
          if (model === undefined) break;
          state.open.delete(model.key);
          model.endTime = at;
          if (event.ok) state.settling = model;
          else {
            model.error = event.failure?.message ?? "failed";
            spans.push(model);
          }
          break;
        }
        case "tool-issued": {
          const tool = child(
            state,
            runId,
            context,
            {
              name: `execute_tool ${event.name}`,
              kind: "tool",
              key: `tool:${event.callId}`,
            },
            at,
          );
          tool.attributes[ATTR_GEN_AI_OPERATION_NAME] = "execute_tool";
          tool.attributes[ATTR_GEN_AI_TOOL_NAME] = event.name;
          tool.attributes[ATTR_GEN_AI_TOOL_CALL_ID] = event.callId;
          if (options.captureContent)
            tool.attributes[ATTR_GEN_AI_TOOL_CALL_ARGUMENTS] = JSON.stringify(
              event.arguments,
            );
          state.open.set(tool.key, tool);
          break;
        }
        case "tool-settled": {
          const tool = state.open.get(`tool:${event.callId}`);
          if (tool === undefined) break;
          state.open.delete(tool.key);
          tool.endTime = at;
          if (event.isError === true) tool.error = "Tool execution failed";
          if (options.captureContent)
            tool.attributes[ATTR_GEN_AI_TOOL_CALL_RESULT] = JSON.stringify(
              event.content,
            );
          spans.push(tool);
          break;
        }
        case "rested":
          spans.push(...close(runId, at));
          break;
        case "gate-opened":
          if (event.gate.type === "answer") spans.push(...close(runId, at));
          break;
        case "ended":
          spans.push(
            ...close(
              runId,
              at,
              event.status === "failed"
                ? (event.failure?.message ?? event.status)
                : undefined,
            ),
          );
          break;
        default:
          break;
      }
      return spans;
    },
  };
}
