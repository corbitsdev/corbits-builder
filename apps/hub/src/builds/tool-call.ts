import { type } from "arktype";

/** One call the model made to a workspace tool, as the sandbox runs it. */
export type ToolCall = {
  readonly id: string;
  readonly name: string;
  readonly arguments: Record<string, unknown>;
};

/** What one call answered: text, an error mark, and the structured detail a check reads. */
export const ToolCallResult = type({
  callId: "string",
  content: "string",
  "isError?": "boolean",
  "detail?": "unknown",
});
export type ToolCallResult = {
  callId: string;
  content: string;
  isError?: boolean;
  detail?: unknown;
};

/** Anything that answers workspace tool calls: the sandbox, or a gate in front of it. */
export type ToolRunner = {
  run(call: ToolCall, signal: AbortSignal): Promise<ToolCallResult>;
};
