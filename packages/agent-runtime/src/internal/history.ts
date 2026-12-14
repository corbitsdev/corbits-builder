// What a long conversation keeps: `trimTurns` is the compactor's pure summary, and `resumeHistory`
// carries an earlier run's conversation into a new one. Neither leaves a call without its result or
// a result without its call, which the providers refuse.
import { posix } from "node:path";
import { Turn, type ContentBlock } from "@corbits-experimental/core-protocol";
import { INPUTS_DIRECTORY } from "@corbits-builder/schemas/app-files";
import {
  compactedResultKey,
  savedResultUri,
} from "@corbits-builder/schemas/saved-result";
import type { WorkspaceToolName } from "@corbits-builder/workspace-tools";
import { type } from "arktype";
import type { CompactionBudget } from "../types.ts";
import {
  checkPassed,
  textOf,
  type ToolCallBlock,
  type ToolResultBlock,
} from "./turns.ts";

// The workspace's file tools, by the names the model knows them by.
const READ_FILE: WorkspaceToolName = "read_file";
const WRITING: readonly WorkspaceToolName[] = ["write_file", "edit_file"];
const WRITE_TOOLS: ReadonlySet<string> = new Set(WRITING);
const FILE_TOOLS: ReadonlySet<string> = new Set([READ_FILE, ...WRITING]);
// A clipped opening read as a whole file: a coder rewrote files it saw only the start of, so a
// long argument or a stale result is replaced by a note and never cut. Shorter ones cost less than
// the note that would stand for them.
const KEEP_CHARS = 600;
const JsonObject = type("Record<string, unknown>");

function shortenValue(value: unknown): unknown {
  if (typeof value === "string") {
    if (value.length <= KEEP_CHARS) return value;
    return `[${String(value.length)} characters written; the file holds them, not kept after compaction]`;
  }
  if (Array.isArray(value)) return value.map(shortenValue);
  if (JsonObject.allows(value)) return shortenObject(value);
  return value;
}

function shortenObject(record: Readonly<Record<string, unknown>>) {
  return Object.fromEntries(
    Object.entries(record).map(([key, item]) => [key, shortenValue(item)]),
  );
}

function shortenCall(block: ToolCallBlock): ToolCallBlock {
  return {
    ...block,
    arguments: shortenObject(block.arguments) as ToolCallBlock["arguments"],
  };
}

const longer = (result: ToolResultBlock, chars: number): boolean =>
  textOf(result.content).length > chars;

// The text of a result replaced by a note, its media and its detail kept.
function withNote(result: ToolResultBlock, note: string): ToolResultBlock {
  return {
    ...result,
    content: [
      { type: "text", text: note },
      ...result.content.filter((item) => item.type !== "text"),
    ],
  };
}

const isReasoning = (block: ContentBlock): boolean =>
  block.type === "thinking" || block.type === "redacted_thinking";

// Call ids repeat across responses (Gemini numbers each response's calls from 0), so a result
// belongs to the latest call of its id before it.
function pairs(turns: readonly Turn[]) {
  const calls = new Map<string, ToolCallBlock>();
  const found: { call: ToolCallBlock; result: ToolResultBlock }[] = [];
  for (const block of turns.flatMap((turn) => turn.content)) {
    if (block.type === "tool_call") calls.set(block.id, block);
    if (block.type !== "tool_result") continue;
    const call = calls.get(block.callId);
    if (call) found.push({ call, result: block });
  }
  return found;
}

function readsInputSpec(call: ToolCallBlock): boolean {
  const path = call.arguments["path"];
  return (
    call.name === READ_FILE &&
    typeof path === "string" &&
    posix.normalize(path).split("/").includes(INPUTS_DIRECTORY)
  );
}

// Results a later call made stale: a file read or written again, or a check failure a later check
// passed. Their calls lose long arguments too.
function superseded(turns: readonly Turn[]) {
  const calls = new Set<ToolCallBlock>();
  const results = new Map<ToolResultBlock, string>();
  const modified = new Map<string, string>();
  const reread = new Set<string>();
  let passed = false;
  for (const { call, result } of pairs(turns).toReversed()) {
    const path = call.arguments["path"];
    if (FILE_TOOLS.has(call.name) && typeof path === "string") {
      const file = posix.normalize(path);
      const view = JSON.stringify([
        file,
        Object.entries(call.arguments)
          .filter(([key]) => key !== "path")
          .toSorted(([a], [b]) => a.localeCompare(b)),
      ]);
      let by: string | undefined;
      if (call.name === READ_FILE && reread.has(view)) by = READ_FILE;
      // A later write does not replace the read of an input spec: no saved result would hold it.
      if (modified.has(file) && !readsInputSpec(call)) by = modified.get(file);
      if (by !== undefined) {
        calls.add(call);
        if (longer(result, KEEP_CHARS)) {
          results.set(
            result,
            `[superseded by a later ${by} of ${file}, not kept after compaction]`,
          );
        }
      }
      if (result.isError !== true && WRITE_TOOLS.has(call.name)) {
        modified.set(file, call.name);
      }
      if (result.isError !== true && call.name === READ_FILE) reread.add(view);
    }
    const verdict = checkPassed(result);
    if (verdict === true) passed = true;
    else if (verdict === false && passed && longer(result, KEEP_CHARS)) {
      results.set(
        result,
        "[a check failure that a later check run passed, not kept after compaction]",
      );
    }
  }
  return { calls, results };
}

/**
 * The turns a compaction leaves in place of `turns`: reasoning dropped, long call arguments and
 * stale results replaced by notes, and any other result longer than the budget replaced by a note
 * naming where read_file finds it whole. Input specs stay whole. The opening turn stays as it is.
 */
export function trimTurns(
  turns: readonly Turn[],
  budget: CompactionBudget,
): Turn[] {
  const chars = budget.maxToolResultChars;
  const stale = superseded(turns);
  const specs = new Set(
    pairs(turns).flatMap(({ call, result }) =>
      readsInputSpec(call) ? [result] : [],
    ),
  );
  return turns.map((turn, index) => {
    if (index === 0) return turn;
    const content = turn.content.flatMap((block): ContentBlock[] => {
      if (isReasoning(block)) return [];
      if (block.type === "tool_call") return [shortenCall(block)];
      if (block.type !== "tool_result") return [block];
      const note = stale.results.get(block);
      if (note !== undefined) return [withNote(block, note)];
      if (specs.has(block) || !longer(block, chars)) return [block];
      const uri = savedResultUri(compactedResultKey(turn.at, block.callId));
      const length = textOf(block.content).length;
      return [
        withNote(
          block,
          `[${String(length)} characters of an earlier result, not kept after compaction; read_file ${uri} returns it]`,
        ),
      ];
    });
    return { ...turn, content };
  });
}

// A resumed run cannot read an earlier run's saved output, so the note sends the agent to the source.
const RESUMED_RESULT_NOTE =
  "[a result of an earlier run, not kept; read the file or run the command again]";

// An earlier run's turn, as Core kept it; a turn Core would refuse is left out.
function coreTurn(value: unknown): Turn | undefined {
  const turn = Turn(value);
  return turn instanceof type.errors ? undefined : turn;
}

const opensTask = (turn: Turn): boolean =>
  turn.role === "user" &&
  !turn.content.some((block) => block.type === "tool_result");

function shortenForResume(turn: Turn, chars: number): Turn {
  return {
    ...turn,
    content: turn.content.flatMap((block): ContentBlock[] => {
      if (isReasoning(block)) return [];
      if (block.type === "tool_call") return [shortenCall(block)];
      if (block.type === "tool_result" && longer(block, chars)) {
        return [withNote(block, RESUMED_RESULT_NOTE)];
      }
      return [block];
    }),
  };
}

// Call ids made unique, a result renamed with the latest call of its id before it, so a
// conversation that repeated ids (Gemini's) is still one a provider takes.
function uniqueCallIds(turns: readonly Turn[]): Turn[] {
  const used = new Set<string>();
  const renamed = new Map<string, string>();
  return turns.map((turn) => ({
    ...turn,
    content: turn.content.map((block): ContentBlock => {
      if (block.type === "tool_call") {
        let id = block.id;
        for (let copy = 1; used.has(id); copy++)
          id = `${block.id}#${String(copy)}`;
        used.add(id);
        renamed.set(block.id, id);
        return { ...block, id };
      }
      if (block.type !== "tool_result") return block;
      const callId = renamed.get(block.callId);
      return callId === undefined ? block : { ...block, callId };
    }),
  }));
}

// The new run is told what it asked or showed was never answered, so it asks again rather than
// assume an answer or forget it asked.
const UNANSWERED_CALL_NOTE =
  "[left unanswered when the earlier run ended; ask or show it again rather than assume an answer]";

/**
 * The turns with every call answered. A run cancelled while a call was open (a question, a screen,
 * a running tool) ended with that call unanswered: it is answered with a note right after its turn.
 * A task cut at the start of the kept window may open on a result whose call is gone, which is left
 * out. Every provider refuses either; a turn left empty is left out.
 */
function everyCallAnswered(turns: readonly Turn[]): Turn[] {
  const answered = new Set(
    turns.flatMap((turn) =>
      turn.content.flatMap((block) =>
        block.type === "tool_result" ? [block.callId] : [],
      ),
    ),
  );
  const called = new Set<string>();
  const paired: Turn[] = [];
  let notes: Turn | undefined;
  for (const turn of turns) {
    const content = turn.content.filter((block) => {
      if (block.type === "tool_call") called.add(block.id);
      return block.type !== "tool_result" || called.has(block.callId);
    });
    if (content.length === 0) continue;
    // The results the call's turn did get join its notes, so the calls of one turn are answered
    // in the one turn after it.
    if (
      notes !== undefined &&
      content.every((block) => block.type === "tool_result")
    ) {
      notes = { ...notes, content: [...notes.content, ...content] };
      paired[paired.length - 1] = notes;
      continue;
    }
    paired.push({ ...turn, content });
    const unanswered = content.flatMap((block): ToolResultBlock[] =>
      block.type === "tool_call" && !answered.has(block.id)
        ? [
            {
              type: "tool_result",
              callId: block.id,
              content: [{ type: "text", text: UNANSWERED_CALL_NOTE }],
              isError: true,
            },
          ]
        : [],
    );
    notes =
      unanswered.length === 0
        ? undefined
        : { role: "user", content: unanswered, at: turn.at };
    if (notes !== undefined) paired.push(notes);
  }
  return paired;
}

/**
 * An earlier run's turns, as RunControl reads them opaquely, for a new run to carry on: its
 * newest whole tasks within
 * `resumeTurns` turns, opening on a message, with reasoning dropped, long call arguments and
 * results replaced by notes, a call left without a result answered by a note, and repeated call
 * ids made unique.
 * Empty when not even the newest task fits.
 */
export function resumeHistory(
  values: readonly unknown[],
  budget: CompactionBudget,
): Turn[] {
  const tasks: Turn[][] = [];
  for (const value of values) {
    const turn = coreTurn(value);
    if (turn === undefined || turn.role === "system") continue;
    if (opensTask(turn)) tasks.push([]);
    tasks.at(-1)?.push(shortenForResume(turn, budget.maxToolResultChars));
  }
  const kept: Turn[] = [];
  for (const task of tasks.toReversed()) {
    if (kept.length + task.length > budget.resumeTurns) break;
    kept.unshift(...task);
  }
  return uniqueCallIds(everyCallAnswered(kept));
}
