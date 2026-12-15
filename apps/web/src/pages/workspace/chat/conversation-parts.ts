import { type } from "arktype";
import type { ConversationPart, PartTool } from "@corbits/react-ui";
import {
  applyRunStreamEvent,
  partialOf,
  type RunStreamEvent,
} from "../../../api/run-stream.ts";

export type LiveTurnState = {
  readonly text: string;
  readonly parts: readonly ConversationPart[];
};

export const emptyLiveTurn: LiveTurnState = { text: "", parts: [] };

type ToolCallSnapshot = {
  readonly id: string;
  readonly name: string;
  readonly partialArguments: string;
};

type FinishedCall = {
  readonly callId: string;
  readonly name: string;
  readonly arguments: PartTool["input"];
};

const ToolCallEntry = type({
  id: "string > 0",
  name: "string > 0",
});

const PartialArgumentsField = type({
  partialArguments: "string",
});

const FinishedCallData = type({
  callId: "string > 0",
  name: "string > 0",
});

function toolCallsOf(
  value: NonNullable<ReturnType<typeof partialOf>>["toolCalls"] | undefined,
): readonly ToolCallSnapshot[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const calls: ToolCallSnapshot[] = [];
  for (const entry of value) {
    const call = ToolCallEntry(entry);
    if (call instanceof type.errors) continue;
    const partial = PartialArgumentsField(entry);
    calls.push({
      id: call.id,
      name: call.name,
      partialArguments:
        partial instanceof type.errors ? "" : partial.partialArguments,
    });
  }
  return calls;
}

/** The call a model finished writing, from an `inference.tool_call.end` frame's data. */
export function finishedCallOf(
  data: RunStreamEvent["data"],
): FinishedCall | undefined {
  const parsed = FinishedCallData(data);
  if (parsed instanceof type.errors) return undefined;
  return {
    callId: parsed.callId,
    name: parsed.name,
    arguments: data?.arguments,
  };
}

function reasoningText(parts: readonly ConversationPart[]): string | undefined {
  const found = parts.find((part) => part.kind === "reasoning");
  return found?.kind === "reasoning" ? found.text : undefined;
}

function toolCalls(parts: readonly ConversationPart[]): readonly PartTool[] {
  return parts.flatMap((part) => (part.kind === "tool-trace" ? [part] : []));
}

function runningTools(
  parts: readonly ConversationPart[],
): readonly ToolCallSnapshot[] {
  return toolCalls(parts).flatMap((part) => {
    if (part.status === "output-available") return [];
    return [
      {
        id: part.toolCallId,
        name: part.name,
        partialArguments: typeof part.input === "string" ? part.input : "",
      },
    ];
  });
}

function finishedTools(
  parts: readonly ConversationPart[],
): Map<string, PartTool> {
  const finished = new Map<string, PartTool>();
  for (const part of toolCalls(parts)) {
    if (part.status === "output-available") finished.set(part.toolCallId, part);
  }
  return finished;
}

/**
 * Fold one native frame onto the live assistant turn. Text follows the same
 * rules as `applyRunStreamEvent`. Thinking and tool calls come from the
 * frame's partial snapshot when it carries them, and a finished tool call
 * keeps its arguments.
 */
export function foldLiveTurn(
  current: LiveTurnState,
  event: RunStreamEvent,
): { turn: LiveTurnState; refresh: boolean } {
  const folded = applyRunStreamEvent(current.text, event);
  if (event.type === "inference.start" || event.type === "inference.error") {
    return { turn: { text: folded.live, parts: [] }, refresh: folded.refresh };
  }
  const partial = partialOf(event);
  const thinking = partial?.thinking ?? reasoningText(current.parts);
  const calls = toolCallsOf(partial?.toolCalls) ?? runningTools(current.parts);
  const finished = finishedTools(current.parts);
  if (event.type === "inference.tool_call.end") {
    const end = finishedCallOf(event.data);
    if (end !== undefined) {
      finished.set(end.callId, {
        kind: "tool-trace",
        toolCallId: end.callId,
        name: end.name,
        status: "output-available",
        input: end.arguments,
      });
    }
  }
  const parts: ConversationPart[] = [];
  if (thinking !== undefined && thinking.length > 0) {
    parts.push({ kind: "reasoning", text: thinking });
  }
  const seen = new Set<string>();
  const tools: PartTool[] = [];
  for (const call of calls) {
    seen.add(call.id);
    const done = finished.get(call.id);
    tools.push(
      done ?? {
        kind: "tool-trace",
        toolCallId: call.id,
        name: call.name,
        status: "running",
        input: call.partialArguments,
      },
    );
  }
  for (const [id, part] of finished) {
    if (!seen.has(id)) tools.push(part);
  }
  parts.push(...tools);
  if (folded.live.length > 0) parts.push({ kind: "text", text: folded.live });
  return { turn: { text: folded.live, parts }, refresh: folded.refresh };
}
