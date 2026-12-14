// Readings of a conversation that the seams and the history functions share. Core keeps each tool
// result in a user turn of its own, so the results of one model call are the user turns between
// its assistant turn and the next.
import type {
  ContentBlock,
  ConversationEntry,
  Turn,
} from "@corbits-experimental/core-protocol";
import { type } from "arktype";

export type ToolCallBlock = Extract<ContentBlock, { type: "tool_call" }>;
export type ToolResultBlock = Extract<ContentBlock, { type: "tool_result" }>;

/** The text blocks of a list of blocks, joined. */
export function textOf(
  blocks: readonly (ContentBlock | ToolResultBlock["content"][number])[],
): string {
  return blocks
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
}

const CheckVerdict = type({ checkPassed: "boolean" });

/** Whether a tool result is a check's verdict, and whether the check passed; undefined for any other result. */
export function checkPassed(result: ToolResultBlock): boolean | undefined {
  const verdict = CheckVerdict(result.detail);
  if (verdict instanceof type.errors) return undefined;
  return result.isError !== true && verdict.checkPassed;
}

/**
 * Whether a turn hands the agent a new task: a user turn with text that is none of the notes the
 * seams showed. A tool result or a seam's note belongs to the task already running.
 */
export function startsTask(turn: Turn, notes: ReadonlySet<string>): boolean {
  if (turn.role !== "user") return false;
  if (turn.content.some((block) => block.type === "tool_result")) return false;
  const text = textOf(turn.content);
  return text.trim() !== "" && !notes.has(text);
}

export type TaskCall = {
  readonly call: ToolCallBlock;
  readonly result: ToolResultBlock | undefined;
};

/** The calls of the task running now, newest first, each with its result when it has one. */
export function taskCalls(
  entries: readonly ConversationEntry[],
  notes: ReadonlySet<string>,
): TaskCall[] {
  const results = new Map<string, ToolResultBlock>();
  const calls: TaskCall[] = [];
  for (const { turn } of entries.toReversed()) {
    if (startsTask(turn, notes)) break;
    for (const block of turn.content.toReversed()) {
      if (block.type === "tool_result") results.set(block.callId, block);
      if (block.type === "tool_call") {
        calls.push({ call: block, result: results.get(block.id) });
      }
    }
  }
  return calls;
}

/** The results that answered the latest assistant turn, oldest first. */
export function latestResults(entries: readonly ConversationEntry[]): {
  readonly call: ToolCallBlock | undefined;
  readonly result: ToolResultBlock;
}[] {
  const at = entries.findLastIndex((entry) => entry.turn.role === "assistant");
  if (at === -1) return [];
  const calls = new Map(
    entries[at]!.turn.content.flatMap((block) =>
      block.type === "tool_call" ? [[block.id, block] as const] : [],
    ),
  );
  return entries
    .slice(at + 1)
    .flatMap(({ turn }) => turn.content)
    .flatMap((block) =>
      block.type === "tool_result"
        ? [{ call: calls.get(block.callId), result: block }]
        : [],
    );
}

/** Whether the conversation ends in tool results alone, with no message or note after them. */
export function endsInResults(entries: readonly ConversationEntry[]): boolean {
  const at = entries.findLastIndex((entry) => entry.turn.role === "assistant");
  const after = entries.slice(at + 1);
  return (
    at !== -1 &&
    after.length > 0 &&
    after.every(({ turn }) =>
      turn.content.every((block) => block.type === "tool_result"),
    )
  );
}

const FAILURE_QUOTE_CHARS = 500;
const ErrorCode = type({ code: "string > 0" });

/** A failure's text cut to what a note or a failure message quotes. */
export function quoteFailure(text: string): string {
  if (text.length <= FAILURE_QUOTE_CHARS) return text;
  return `${text.slice(0, FAILURE_QUOTE_CHARS)}…`;
}

// Two failures are the same mistake when they share a code, as a `code:` prefix or a JSON body's
// code, or else the same words.
function failureKey(text: string): string {
  const code = /^([a-z][a-z0-9_.-]*):/.exec(text)?.[1];
  if (code !== undefined) return code;
  if (text.trimStart().startsWith("{")) {
    try {
      const body = ErrorCode(JSON.parse(text));
      if (!(body instanceof type.errors)) return body.code;
    } catch (cause) {
      if (!(cause instanceof SyntaxError)) throw cause;
    }
  }
  return text.trim().replaceAll(/\s+/g, " ");
}

export type Streak = {
  readonly count: number;
  readonly latest: string;
  /** The call id of the streak's oldest failure, which names the streak. */
  readonly first: string;
};

/**
 * The model calls in a row, newest first within the running task, whose results all failed the
 * same way. One call's batch of results failing alike counts once.
 */
export function identicalFailures(
  entries: readonly ConversationEntry[],
  notes: ReadonlySet<string>,
): Streak {
  let count = 0;
  let key: string | undefined;
  let latest = "";
  let first = "";
  let counted = false;
  for (const { turn } of entries.toReversed()) {
    if (startsTask(turn, notes)) break;
    if (turn.role === "assistant") {
      counted = false;
      continue;
    }
    for (const block of turn.content.toReversed()) {
      if (block.type !== "tool_result") continue;
      if (block.isError !== true) return { count, latest, first };
      const said = textOf(block.content);
      const next = failureKey(said);
      if (key === undefined) {
        key = next;
        latest = said;
      }
      if (next !== key) return { count, latest, first };
      first = block.callId;
      if (!counted) count += 1;
      counted = true;
    }
  }
  return { count, latest, first };
}

/** Failed checks in a row within the running task, edits and reads between them left out. */
export function checkFailures(
  entries: readonly ConversationEntry[],
  notes: ReadonlySet<string>,
): Streak & { readonly check: string } {
  let count = 0;
  let latest = "";
  let first = "";
  let check = "";
  for (const { call, result } of taskCalls(entries, notes)) {
    const passed = result && checkPassed(result);
    if (passed === undefined) continue;
    if (passed) break;
    if (count === 0) {
      latest = textOf(result!.content).trim();
      check = call.name;
    }
    first = call.id;
    count += 1;
  }
  return { count, latest, first, check };
}
