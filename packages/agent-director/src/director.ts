import { deflateSync } from "node:zlib";
import { type } from "arktype";
import { defaultDirectorFactory, defineDirector } from "@intx/agent/authoring";
import type {
  ConversationTurn,
  ReactorAction,
  ReactorDirector,
  ReactorInboundEvent,
  ReactorState,
  ToolCall,
} from "@intx/types/runtime";
import type { DoneChecks } from "@corbits-builder/schemas/activity";
import { isNonAppPath } from "@corbits-builder/schemas/app-files";
import {
  DONE_CHECKS_TOOL,
  readCheckDetail,
  readDoneChecks,
} from "@corbits-builder/schemas/check-detail";
import {
  Effort,
  REPETITION_ABORT,
  type Timeouts,
} from "@corbits-builder/schemas/models";
import { COORDINATOR_NOTE_LEAD } from "@corbits-builder/schemas/native-specialist";
import { accessRefused } from "@corbits-builder/plugin/http-json";
import { BLOCKED_RULE, END_BLOCKED_RUN, REPORT_BLOCKED } from "./blocked.ts";
import {
  finishCheckFailureStreak,
  isTaskTurn,
  readTaskCalls,
  withBlockedExit,
  type TaskCall,
} from "./brakes.ts";
import {
  DEFAULT_FAILURE_REPLIES,
  SIGN_IN_REJECTED,
  withRetryPolicy,
  type FailureReplies,
} from "./retry.ts";
import {
  DROP_DEGENERATE,
  HELD_REPLY,
  isDirectorNote,
  textOf,
} from "./turn-compactor.ts";

export { finishCheckFailureStreak, SIGN_IN_REJECTED };

export type CompactionPolicy = {
  compactor: string;
  shouldCompact: (signal: {
    usage: { input: number; cacheRead: number; cacheWrite: number } | undefined;
    provider: string | undefined;
    model: string | undefined;
    idleMs: number;
    limit: number;
  }) => string | undefined;
};

export type FinishCheckHolds = {
  unrun: (check: string) => string;
  failed: (check: string) => string;
  changed: (check: string) => string;
};

export type DirectorOptions = {
  compaction?: CompactionPolicy;
  finishCheckHolds?: FinishCheckHolds;
  failureReplies?: FailureReplies;
};

const DEFAULT_FINISH_CHECK_HOLDS: FinishCheckHolds = {
  unrun: (check: string) =>
    `${check} has not run in this task, so the work is not done yet. Run ${check} after your last change.`,
  failed: (check: string) =>
    `The last ${check} run failed, so the work is not done yet. Fix what it reported and run ${check} again after your last change.`,
  changed: (check: string) =>
    `Files changed after ${check} last passed, so the work is not done yet. Make ${check} your last call; any change after it counts, even one to a build folder.`,
};

const MAX_DEGENERATE_TURNS = 2;
// Resampling after a cut stream uses a fresh seed and presence penalty on already-emitted tokens.
const RESAMPLE_PRESENCE_PENALTY = 0.5;
const resample = () => ({
  seed: Math.floor(Math.random() * 2 ** 31),
  presence_penalty: RESAMPLE_PRESENCE_PENALTY,
});
const DEGENERATE_TURNS = `model_degenerate_turns: ${MAX_DEGENERATE_TURNS + 1} turns in one task repeated one passage`;
const DEGENERATE_COMPRESSION = 0.2;
const DEGENERATE_REASONING_COMPRESSION = 0.08;
const MAX_EMPTY_TURNS = 3;
const MAX_UNCHECKED_REPLIES = 3;
const FINISH_OR_SAY_WHY = ` Do that, then reply. If it cannot be done, reply saying why; after ${MAX_UNCHECKED_REPLIES} held replies the run ends as not finished, with your last reply as the reason.`;
const SHELL_WRITE =
  /(?<![0-9&])>>?\s*(?!&|\/dev\/null)\S|\b(tee|sed\s+-i|mv|cp|rm|touch)\b/;
const WRITE_TOOLS = new Set(["write_file", "edit_file"]);
const DESIGN_CHOSEN_BY_BUILDER =
  "This design was chosen automatically because the person handed approvals over to Builder; they can ask to see or change it.";

const DoneConfig = type({
  "+": "reject",
  plugin: "string > 0",
  checks: type("string > 0").array().atLeastLength(1),
});
type Done = typeof DoneConfig.infer;

const DirectorConfigSchema = type({
  contextWindow: "number.integer > 0",
  compactAt: "0 < number < 1",
  "checkBeforeDone?": "string > 0 | null",
  "fileBeforeDone?": "boolean",
  "done?": type.or(DoneConfig, "null"),
  "replyOnFailure?": "boolean",
  "presents?": "string | null",
  "asks?": "string[]",
  "routineEffort?": type.or(Effort, "null"),
  timeouts: {
    "+": "reject",
    "totalTimeoutMs?": "number.integer > 0",
    "inactivityTimeoutMs?": "number.integer > 0",
  },
});

function toActionList(
  decided: ReactorAction | ReactorAction[],
): ReactorAction[] {
  if (Array.isArray(decided)) return decided;
  return [decided];
}

function compressesBelow(text: string, ratio: number): boolean {
  return (
    text.length > 8000 &&
    deflateSync(text).length < Buffer.byteLength(text) * ratio
  );
}

function isDegenerateTurn(turn: ConversationTurn): boolean {
  if (
    turn.role !== "assistant" ||
    turn.content.some((block) => block.type === "tool_call")
  ) {
    return false;
  }
  const text = textOf(turn.content);
  if (text.trim()) return compressesBelow(text, DEGENERATE_COMPRESSION);
  const thinking = turn.content
    .filter((block) => block.type === "thinking")
    .map((block) => block.thinking)
    .join("");
  return compressesBelow(thinking, DEGENERATE_REASONING_COMPRESSION);
}

// A turn cut off while reasoning ends in a thinking block, which Anthropic refuses on replay.
function isCutOffTurn(turn: ConversationTurn): boolean {
  return (
    turn.role === "assistant" &&
    !turn.content.some(
      (block) =>
        block.type === "tool_call" ||
        (block.type === "text" && block.text.trim()),
    )
  );
}

// Serializes turns containing 2+ approval-asking calls so each parked call is answered in order.
function nextAskingCall(
  event: ReactorInboundEvent,
  turns: ConversationTurn[],
  asks: ReadonlySet<string>,
): ToolCall | undefined {
  if (
    event.type !== "inference.done" &&
    event.type !== "tool.done" &&
    event.type !== "resume.tool_result"
  ) {
    return undefined;
  }
  const at = turns.findLastIndex((turn) => turn.role === "assistant");
  const asking = turns[at]?.content.filter(
    (block) => block.type === "tool_call" && asks.has(block.name),
  );
  if (asking === undefined || asking.length < 2) return undefined;
  const answered = new Set<string>();
  for (const turn of turns.slice(at + 1)) {
    for (const block of turn.content) {
      if (block.type === "tool_result") answered.add(block.callId);
    }
  }
  const call = turns[at]?.content.find(
    (block) => block.type === "tool_call" && !answered.has(block.id),
  );
  if (call?.type !== "tool_call") return undefined;
  return { id: call.id, name: call.name, arguments: call.arguments };
}

function formatNotFinished(reason: string, lastWords: string): string {
  return `not_finished: ${MAX_UNCHECKED_REPLIES + 1} replies in a row came before the work was done. ${reason} Its last reply: ${JSON.stringify(lastWords)}`;
}

function formatFailedDoneChecks(
  done: Done,
  ran: Extract<DoneChecks, { results: unknown }>,
): string | undefined {
  const failed = ran.results.filter(({ result }) => result === "fail");
  if (failed.length === 0) return undefined;
  let at = "";
  if (ran.commit !== undefined) at = ` at commit ${ran.commit}`;
  const each = failed.map(({ check, summary, evidence }) => {
    let detail = `${done.plugin} ${check} failed: ${summary}`;
    if (evidence.length > 0) detail += `\nEvidence:\n${evidence.join("\n")}`;
    return detail;
  });
  return `Builder ran the checks the work must pass on the app as saved${at}, and ${each.join("\n\n")}\n\nFix the app so they pass; they run again on your next reply.`;
}

function refusedBeforeReply(turns: readonly ConversationTurn[]): boolean {
  for (let index = turns.length - 2; index >= 0; index -= 1) {
    const { role, content } = turns[index]!;
    if (role === "assistant") return false;
    if (
      content.some(
        (block) => block.type === "tool_result" && accessRefused(block.detail),
      )
    ) {
      return true;
    }
  }
  return false;
}

function modifiesAppFiles(call: TaskCall): boolean {
  if (WRITE_TOOLS.has(call.name)) return !isNonAppPath(call.path);
  return (
    call.name === "run_shell" &&
    typeof call.command === "string" &&
    SHELL_WRITE.test(call.command)
  );
}

function finishCheckState(
  turns: readonly ConversationTurn[],
): "done" | "unrun" | "failed" | "changed" {
  let changed = false;
  for (const call of readTaskCalls(turns)) {
    if (call.check) {
      if (call.isError || !call.check.checkPassed) return "failed";
      if (changed) return "changed";
      return "done";
    }
    if (modifiesAppFiles(call)) changed = true;
  }
  if (changed) return "unrun";
  return "done";
}

// A failed finish check or a director's note means the task is in recovery until a check passes.
// One turn holds one model call's results, so any check failing among them keeps it in recovery.
function needsFullEffort(turns: readonly ConversationTurn[]): boolean {
  for (const turn of turns.toReversed()) {
    if (isTaskTurn(turn)) return false;
    if (turn.role !== "user") continue;
    let checked = false;
    for (const block of turn.content) {
      if (block.type === "text" && isDirectorNote(block.text)) return true;
      if (block.type !== "tool_result") continue;
      const check = readCheckDetail(block.detail);
      if (!check) continue;
      if (block.isError === true || !check.checkPassed) return true;
      checked = true;
    }
    if (checked) return false;
  }
  return false;
}

// A director's options override the step's, so a routine turn sends the lower effort and a
// recovery turn sends none, which leaves the step's full effort in place.
function withRoutineEffort(
  director: ReactorDirector,
  effort: Effort,
): ReactorDirector {
  return {
    decide: async (event, state, caps) => {
      const decided = await director.decide(event, state, caps);
      if (needsFullEffort(state.turns)) return decided;
      return toActionList(decided).map((action) => {
        if (action.type !== "infer") return action;
        return { ...action, options: { ...action.options, effort } };
      });
    },
  };
}

function isFilingCall(call: TaskCall): boolean {
  return (
    !call.isError &&
    (call.name === "write_artifact" ||
      call.name === "file_package" ||
      call.check?.filed === true)
  );
}

function findLastFiling(
  turns: readonly ConversationTurn[],
): TaskCall | undefined {
  for (const call of readTaskCalls(turns)) {
    if (isFilingCall(call)) return call;
    if (modifiesAppFiles(call)) return undefined;
  }
  return undefined;
}

function resolveFiledEnding(
  turns: readonly ConversationTurn[],
  presents: string,
): string | undefined {
  const filing = findLastFiling(turns);
  if (!filing) return undefined;
  if (filing.check?.designChosen) return DESIGN_CHOSEN_BY_BUILDER;
  return presents;
}

function findReplyHoldReason(
  config: {
    checkBeforeDone?: string | null;
    fileBeforeDone?: boolean;
  },
  turns: readonly ConversationTurn[],
  holds: FinishCheckHolds,
): string | undefined {
  if (refusedBeforeReply(turns)) return undefined;
  if (config.checkBeforeDone) {
    const state = finishCheckState(turns);
    if (state !== "done") {
      return holds[state](config.checkBeforeDone);
    }
  }
  if (config.fileBeforeDone && findLastFiling(turns) === undefined) {
    if (config.checkBeforeDone) {
      return `The design option is not filed yet; ${config.checkBeforeDone} validates and files it.`;
    }
    return "The document is not filed yet; write_artifact files it.";
  }
  return undefined;
}

function compactionSignal(state: ReactorState, limit: number) {
  // The provider last saw the prompt when it wrote the last assistant turn.
  const lastReply = state.turns.findLast((turn) => turn.role === "assistant");
  let idleMs = 0;
  if (lastReply) idleMs = Date.now() - lastReply.timestamp;
  return {
    usage: state.lastCycleUsage ?? undefined,
    provider: state.lastCycleSource?.provider,
    model: state.lastCycleSource?.model,
    idleMs,
    limit,
  };
}

/** Creates a Builder agent director with optional pluggable compaction, brakes, and retry policy. */
export function createDirector(
  packageName: string,
  options: DirectorOptions = {},
) {
  const {
    compaction,
    finishCheckHolds = DEFAULT_FINISH_CHECK_HOLDS,
    failureReplies = DEFAULT_FAILURE_REPLIES,
  } = options;
  return defineDirector<{
    contextWindow: number;
    compactAt: number;
    checkBeforeDone?: string | null;
    fileBeforeDone?: boolean;
    done?: Done | null;
    replyOnFailure?: boolean;
    presents?: string | null;
    asks?: string[];
    routineEffort?: Effort | null;
    timeouts: Timeouts;
  }>({
    id: `${packageName}/compacting`,
    configSchema: DirectorConfigSchema,
    factory: (config, env, agent) => {
      // Done checks and ending a blocked run are director-only calls, never offered to the model.
      const offered = agent.toolDefinitions.filter(
        (tool) =>
          tool.name !== DONE_CHECKS_TOOL && tool.name !== END_BLOCKED_RUN,
      );
      const blocks = offered.some((tool) => tool.name === REPORT_BLOCKED);
      let systemPrompt = agent.systemPrompt;
      if (blocks) systemPrompt = `${agent.systemPrompt}\n\n${BLOCKED_RULE}`;
      const inner = defaultDirectorFactory({}, env, {
        systemPrompt,
        toolDefinitions: offered,
        compactorNames: agent.compactorNames,
      }) as ReactorDirector;
      const asks = new Set(config.asks);
      const limit = Math.floor(config.contextWindow * config.compactAt);
      let compactedSinceInference = false;
      let emptyTurns = 0;
      let degenerateTurns = 0;
      let uncheckedReplies = 0;
      let checking:
        | {
            callId: string;
            replied: Extract<ReactorInboundEvent, { type: "inference.done" }>;
          }
        | undefined;
      let checkedTurn: ConversationTurn | undefined;
      let doneRuns = 0;
      let unrunChecks = 0;

      const hold = (
        caps: Parameters<ReactorDirector["decide"]>[2],
        notDone: string,
        lastWords: string,
      ) => {
        uncheckedReplies += 1;
        if (uncheckedReplies > MAX_UNCHECKED_REPLIES) {
          throw new Error(formatNotFinished(notDone, lastWords));
        }
        return [
          caps.checkpoint("reply-before-done"),
          caps.compact(
            DROP_DEGENERATE,
            HELD_REPLY + notDone + FINISH_OR_SAY_WHY,
          ),
        ];
      };

      const failRunaways = (caps: Parameters<ReactorDirector["decide"]>[2]) => {
        if (config.replyOnFailure) {
          return [
            caps.checkpoint("degenerate-turns"),
            caps.reply(DEGENERATE_TURNS),
          ];
        }
        throw new Error(DEGENERATE_TURNS);
      };

      const director: ReactorDirector = {
        decide: async (event, state, caps) => {
          if (event.type === "message.received") degenerateTurns = 0;
          const { done } = config;
          if (
            done &&
            event.type === "tool.done" &&
            event.result.callId === checking?.callId
          ) {
            const { replied } = checking;
            checking = undefined;
            const lastWords = textOf(replied.turn.content);
            const ran = readDoneChecks(event.result);
            const names = done.checks
              .map((check) => `${done.plugin} ${check}`)
              .join(", ");
            if ("unrun" in ran) {
              unrunChecks += 1;
              if (unrunChecks > 1) {
                throw new Error(
                  `not_finished: ${names} could not be run on the app as saved: ${ran.unrun}. Its last reply: ${JSON.stringify(lastWords)}`,
                );
              }
              return hold(
                caps,
                `Builder could not run ${names} on the app as saved, so the work is not known to be done: ${ran.unrun}.`,
                lastWords,
              );
            }
            unrunChecks = 0;
            const failed = formatFailedDoneChecks(done, ran);
            if (failed) return hold(caps, failed, lastWords);
            checkedTurn = replied.turn;
            return director.decide(replied, state, caps);
          }

          if (
            event.type === "inference.error" &&
            event.error.category === "protocol_mismatch" &&
            event.error.message.startsWith(REPETITION_ABORT)
          ) {
            degenerateTurns += 1;
            if (degenerateTurns <= MAX_DEGENERATE_TURNS) {
              return [
                caps.checkpoint("repetition-abort"),
                caps.infer({
                  systemPrompt,
                  tools: offered,
                  providerOptions: resample(),
                }),
              ];
            }
            return failRunaways(caps);
          }

          if (event.type === "inference.done") {
            compactedSinceInference = false;
            if (isDegenerateTurn(event.turn)) {
              degenerateTurns += 1;
              if (degenerateTurns <= MAX_DEGENERATE_TURNS) {
                return [
                  caps.checkpoint("degenerate-turn"),
                  caps.compact(DROP_DEGENERATE, "degenerate turn"),
                ];
              }
              return failRunaways(caps);
            }
            const acted = !isCutOffTurn(event.turn);
            if (acted) emptyTurns = 0;
            else emptyTurns += 1;
            if (!acted && emptyTurns <= MAX_EMPTY_TURNS) {
              return [
                caps.checkpoint("cut-off-turn"),
                caps.compact(DROP_DEGENERATE, "cut-off turn"),
              ];
            }
            if (!acted) {
              return [
                caps.checkpoint("cut-off-turns"),
                caps.reply(
                  `model_turns_cut_off: ${MAX_EMPTY_TURNS + 1} turns in a row spent the whole output budget without acting`,
                ),
              ];
            }
            const replying = !event.turn.content.some(
              (block) => block.type === "tool_call",
            );
            let notDone: string | undefined;
            if (replying) {
              notDone = findReplyHoldReason(
                config,
                state.turns,
                finishCheckHolds,
              );
            }
            if (notDone) return hold(caps, notDone, textOf(event.turn.content));
            if (
              replying &&
              done &&
              event.turn !== checkedTurn &&
              !refusedBeforeReply(state.turns)
            ) {
              doneRuns += 1;
              checking = { callId: `done-checks-${doneRuns}`, replied: event };
              return [
                caps.checkpoint("done-checks"),
                caps.executeTools(
                  [
                    {
                      id: checking.callId,
                      name: DONE_CHECKS_TOOL,
                      arguments: { plugin: done.plugin, checks: done.checks },
                    },
                  ],
                  false,
                  false,
                ),
              ];
            }
            if (replying) uncheckedReplies = 0;
          }

          if (
            compaction !== undefined &&
            event.type === "inference.error" &&
            event.error.category === "context_overflow" &&
            !compactedSinceInference
          ) {
            compactedSinceInference = true;
            return [
              caps.checkpoint("context-overflow"),
              caps.compact(compaction.compactor, "context_overflow"),
            ];
          }

          const next = nextAskingCall(event, state.turns, asks);
          if (next) {
            return [
              caps.checkpoint("tool-execution"),
              caps.executeTools([next], false),
            ];
          }

          const decided = await inner.decide(event, state, caps);
          const list = toActionList(decided);
          let ending: string | undefined;
          if (config.presents) {
            ending = resolveFiledEnding(state.turns, config.presents);
          }
          let actions = decided;
          if (ending) {
            actions = list.map((action) => {
              if (action.type !== "reply") return action;
              return caps.reply(
                `${action.content}${COORDINATOR_NOTE_LEAD}${ending}`,
              );
            });
          }

          if (
            compaction !== undefined &&
            !compactedSinceInference &&
            list.some((action) => action.type === "infer")
          ) {
            const compactReason = compaction.shouldCompact(
              compactionSignal(state, limit),
            );
            if (compactReason !== undefined) {
              compactedSinceInference = true;
              return [
                caps.checkpoint("compact"),
                caps.compact(compaction.compactor, compactReason),
              ];
            }
          }
          return actions;
        },
      };

      let directed = withBlockedExit(
        director,
        blocks,
        config.checkBeforeDone ?? undefined,
      );
      // Only a checked run has a failure to escalate on, so only it takes routine turns lower.
      if (config.routineEffort && (config.checkBeforeDone || config.done))
        directed = withRoutineEffort(directed, config.routineEffort);
      return withRetryPolicy(
        directed,
        !config.replyOnFailure,
        config.timeouts,
        failureReplies,
      );
    },
  });
}
