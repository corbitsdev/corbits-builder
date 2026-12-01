import { type } from "arktype";
import type { ConversationTurn, ReactorDirector } from "@intx/types/runtime";
import type { RunBlock } from "@corbits-builder/schemas/activity";
import {
  readCheckDetail,
  type CheckDetail,
} from "@corbits-builder/schemas/check-detail";
import { END_BLOCKED_RUN, REPORT_BLOCKED } from "./blocked.ts";
import {
  DROP_DEGENERATE,
  isDirectorNote,
  REPEATED_FAILURE,
  textOf,
} from "./turn-compactor.ts";

// A user turn that hands the agent a new task: mail, rather than a tool result or a director's note.
export function isTaskTurn(turn: ConversationTurn): boolean {
  return (
    turn.role === "user" &&
    turn.content.some(
      (block) => block.type === "text" && !isDirectorNote(block.text),
    )
  );
}

export type TaskCall = {
  id: string;
  name: string;
  command: unknown;
  path: string | undefined;
  check: CheckDetail | undefined;
  detail: unknown;
  isError: boolean;
  content: string | undefined;
};

// Returns the active task's tool calls, newest first (everything after the last mail turn).
export function readTaskCalls(turns: readonly ConversationTurn[]): TaskCall[] {
  const results = new Map<
    string,
    { detail: unknown; isError: boolean; content: string }
  >();
  const calls: TaskCall[] = [];
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index]!;
    if (isTaskTurn(turn)) break;
    for (const block of [...turn.content].reverse()) {
      if (block.type === "tool_result") {
        results.set(block.callId, {
          detail: block.detail,
          isError: block.isError === true,
          content: textOf(block.content).trim(),
        });
      }
      if (block.type === "tool_call") {
        const result = results.get(block.id);
        const rawPath = block.arguments["path"];
        let path: string | undefined;
        if (typeof rawPath === "string") path = rawPath;
        calls.push({
          id: block.id,
          name: block.name,
          command: block.arguments["command"],
          path,
          check: readCheckDetail(result?.detail),
          detail: result?.detail,
          isError: result?.isError ?? true,
          content: result?.content,
        });
      }
    }
  }
  return calls;
}

const NOTE_AFTER_FAILURES = 3;
const END_AFTER_FAILURES = 6;
const CHECK_WARN_AFTER = 5;
const CHECK_END_AFTER = 8;
const FAILURE_QUOTE_CHARS = 500;

const JsonErrorCode = type({ code: "string > 0" });

function quoteFailure(text: string): string {
  if (text.length > FAILURE_QUOTE_CHARS) {
    return `${text.slice(0, FAILURE_QUOTE_CHARS)}…`;
  }
  return text;
}

function findFailureKey(text: string): string {
  const code = /^([a-z][a-z0-9_.-]*):/.exec(text)?.[1];
  if (code !== undefined) return code;
  if (text.trimStart().startsWith("{")) {
    try {
      const body = JsonErrorCode(JSON.parse(text));
      if (!(body instanceof type.errors)) return body.code;
    } catch (cause) {
      if (!(cause instanceof SyntaxError)) throw cause;
    }
  }
  return text.trim().replaceAll(/\s+/g, " ");
}

function countIdenticalFailureStreak(turns: readonly ConversationTurn[]) {
  let count = 0;
  let key: string | undefined;
  let latest = "";
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index]!;
    if (isTaskTurn(turn)) return { count, latest };
    // One turn holds one model call's results; a batch failing alike counts as one mistake.
    let counted = false;
    for (const block of [...turn.content].reverse()) {
      if (block.type !== "tool_result") continue;
      const said = textOf(block.content);
      if (block.isError !== true) return { count, latest };
      const nextKey = findFailureKey(said);
      if (count === 0) {
        key = nextKey;
        latest = said;
      }
      if (nextKey !== key) return { count, latest };
      if (!counted) count += 1;
      counted = true;
    }
  }
  return { count, latest };
}

// Counts consecutive failed finish checks in the active task, ignoring intervening edits/reads.
export function finishCheckFailureStreak(turns: readonly ConversationTurn[]) {
  let count = 0;
  let latest: string | undefined;
  let firstCallId: string | undefined;
  for (const call of readTaskCalls(turns)) {
    if (!call.check) continue;
    if (!call.isError && call.check.checkPassed) break;
    if (count === 0 && call.content) latest = call.content;
    firstCallId = call.id;
    count += 1;
  }
  return { count, latest, firstCallId };
}

function formatCheckFailureNote(
  checkName: string,
  count: number,
  latest: string | undefined,
  blocks: boolean,
): string {
  const remaining = Math.max(0, CHECK_END_AFTER - count);
  let note = `${REPEATED_FAILURE}${checkName} failed ${count} times in a row.`;
  if (latest !== undefined) {
    note += ` Latest: ${JSON.stringify(quoteFailure(latest))}.`;
  }
  note += " Diagnose the root cause before editing again";
  if (blocks) {
    note += ` (${remaining} attempts left, or call ${REPORT_BLOCKED})`;
  }
  return `${note}.`;
}

function formatRepeatedFailureNote(latest: string, blocks: boolean): string {
  let note = `${REPEATED_FAILURE}your last ${NOTE_AFTER_FAILURES} calls failed with the same error: ${JSON.stringify(quoteFailure(latest))}. Trying again will not change it. Take a different approach`;
  if (blocks) {
    note += `, or if nothing you can do changes it, report the block with ${REPORT_BLOCKED}`;
  }
  return `${note}.`;
}

function hasReportedBlock(turns: readonly ConversationTurn[]): boolean {
  return readTaskCalls(turns).some(
    (call) => call.name === REPORT_BLOCKED && !call.isError,
  );
}

type Caps = Parameters<ReactorDirector["decide"]>[2];

// Wraps a director with repeated-failure brakes, finish-check failure caps, and blocked exits.
export function withBlockedExit(
  director: ReactorDirector,
  blocks: boolean,
  checkBeforeDone?: string,
): ReactorDirector {
  let endCall: string | undefined;
  let endings = 0;
  let noted = false;
  let warnedCheckStreak: string | undefined;

  const endBlocked = (caps: Caps, block: RunBlock | Record<string, never>) => {
    endings += 1;
    endCall = `end-blocked-${endings}`;
    return [
      caps.checkpoint("blocked"),
      caps.executeTools(
        [{ id: endCall, name: END_BLOCKED_RUN, arguments: block }],
        false,
        false,
      ),
    ];
  };

  const evaluateBrake = (turns: readonly ConversationTurn[], caps: Caps) => {
    if (checkBeforeDone) {
      const checkStreak = finishCheckFailureStreak(turns);
      if (checkStreak.count < CHECK_WARN_AFTER) {
        warnedCheckStreak = undefined;
      } else if (blocks && checkStreak.count >= CHECK_END_AFTER) {
        let reason = `${checkBeforeDone} failed ${checkStreak.count} times in a row.`;
        if (checkStreak.latest !== undefined) {
          reason = quoteFailure(checkStreak.latest);
        }
        return endBlocked(caps, {
          reason,
          tried: `Ended by Builder after ${checkStreak.count} consecutive ${checkBeforeDone} failures in one task.`,
        });
      } else if (warnedCheckStreak !== checkStreak.firstCallId) {
        warnedCheckStreak = checkStreak.firstCallId;
        return [
          caps.checkpoint("repeated-check-failures"),
          caps.compact(
            DROP_DEGENERATE,
            formatCheckFailureNote(
              checkBeforeDone,
              checkStreak.count,
              checkStreak.latest,
              blocks,
            ),
          ),
        ];
      }
    }
    const streak = countIdenticalFailureStreak(turns);
    if (streak.count < NOTE_AFTER_FAILURES) {
      noted = false;
      return undefined;
    }
    if (blocks && streak.count >= END_AFTER_FAILURES) {
      return endBlocked(caps, {
        reason: quoteFailure(streak.latest),
        tried: `Ended by Builder after ${END_AFTER_FAILURES} identical failures in a row.`,
      });
    }
    if (noted) return undefined;
    noted = true;
    return [
      caps.checkpoint("repeated-failures"),
      caps.compact(
        DROP_DEGENERATE,
        formatRepeatedFailureNote(streak.latest, blocks),
      ),
    ];
  };

  return {
    decide: async (event, state, caps) => {
      if (event.type === "tool.done" && event.result.callId === endCall) {
        endCall = undefined;
        const { content, isError } = event.result;
        if (isError) {
          let text: string;
          if (typeof content === "string") text = content;
          else text = JSON.stringify(content);
          throw new Error(`blocked_run_not_ended: ${text}`);
        }
        return [caps.checkpoint("blocked-run-ending"), caps.wait()];
      }
      if (
        blocks &&
        event.type === "inference.done" &&
        !event.turn.content.some((block) => block.type === "tool_call") &&
        hasReportedBlock(state.turns)
      ) {
        return endBlocked(caps, {});
      }
      const decided = await director.decide(event, state, caps);
      let actions = [decided].flat();
      if (Array.isArray(decided)) actions = decided;
      const infers = actions.some((action) => action.type === "infer");
      if (
        infers &&
        (event.type === "tool.done" || event.type === "resume.tool_result")
      ) {
        return evaluateBrake(state.turns, caps) ?? decided;
      }
      return decided;
    },
  };
}
