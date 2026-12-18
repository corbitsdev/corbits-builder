// What the hub says of its agents: the bounds every director runs within
// and the wording the directors' seams fill in. The model is never named here: it is bound per call,
// so a change of model never changes a director.
import type {
  AgentWording,
  Brakes,
  CompactionBudget,
} from "@corbits-builder/agent-runtime";
import { HUB_NOTE_LEAD } from "@corbits-builder/schemas/conversation";

// Tool rounds in a row before a run fails: the coordinator answers the person between rounds, so a
// hundred in a row is a loop; a specialist's build legitimately runs hundreds of calls.
export const TOOL_ROUND_LIMITS = { coordinator: 100, specialist: 1_000 };

// Identical failures in a row before the agent is told, and before a specialist's run ends; and
// failed checks in a row, higher, since fixing a build legitimately fails a few times.
export const BRAKES: Brakes = {
  noteAfterFailures: 3,
  endAfterFailures: 6,
  noteAfterCheckFailures: 5,
  endAfterCheckFailures: 8,
};

// Replies held on unfinished work before a specialist's run ends as not finished.
export const MAX_HELD_REPLIES = 3;

// What compaction leaves whole and what a resumed run carries. A trimmed result stays readable by
// the key its note names, so the cap trades only context for a read. Below the cold-cache floor a
// cold cache costs less to rewrite than a compaction loses.
export const COMPACTION: CompactionBudget = {
  keepTurns: 8,
  maxToolResultChars: 2_000,
  resumeTurns: 200,
  minColdTokens: 15_000,
};

const HELD_REPLY = "Builder held your reply, so no one has read it yet: ";
const REPEATED_FAILURE = "Builder noticed your calls failing the same way: ";
const MODEL_CALL_FAILED =
  "The model call failed, so I could not answer. Send your message again; if it keeps failing, check the provider in Settings, Providers.";

// What the coordinator reads of any failed child, after the line the person sees. The recorded
// reason ends the note: the conversation shows the person everything after it as the failure's
// details, so the coordinator's guidance comes before it.
const CHILD_FAILED =
  "The {plugin} {action} action in run {runId} failed before finishing, so no result is coming from it. When the recorded code below is blocked, do not start the same work again until its cause is dealt with: fix the cause, take another route, or tell the person what blocks it. Otherwise tell the person what failed and what fixing it involves, and ask them before starting it again, unless they let you decide.\n\nRecorded reason ({code}): {reason}";

/**
 * Every template the directors fill, with the `{placeholders}` agent-runtime documents on
 * AgentWording. `failures` is the coordinator's reply in place of a failed model call, by the
 * Failure code the inference port answers.
 */
export const AGENT_WORDING: AgentWording = {
  holds: {
    held: `${HELD_REPLY}{reasons} Do that, then reply. If it cannot be done, reply saying why; after {max} held replies the run ends as not finished, with your last reply as the reason.`,
    notFinished:
      "{count} replies in a row came before the work was done. {reasons} Its last reply: {reply}",
    repeatedCheckFailure: `${REPEATED_FAILURE}{check} failed {count} times in a row. Latest: {latest}. Diagnose the root cause before editing again ({remaining} attempts left, or call report_blocked).`,
  },
  failures: {
    "degenerate-turn":
      "The model kept repeating itself, so I stopped it. Send your message again.",
    "cut-off-turn":
      "The model's reply was cut off before it finished, so I could not answer. Send your message again, or ask for a smaller step.",
    "model-unauthorized":
      "Your model provider refused access, so I could not answer. Reconnect the provider in Settings, Providers, or choose a model your account can use, then send your message again.",
    "model-quota":
      "Your model provider says a usage or rate limit is reached, so I could not answer. Wait a moment and send your message again, or check your plan with the provider.",
    "model-unavailable":
      "The model provider could not be reached or had a problem, so I could not answer. Send your message again; if it keeps failing, check the provider in Settings, Providers.",
    "context-overflow":
      "This conversation has grown past what the model can read at once, so I could not answer. Start a new project or ask for a shorter task.",
    "model-timeout": MODEL_CALL_FAILED,
    "protocol-mismatch": MODEL_CALL_FAILED,
    "max-turns":
      "I made too many tool calls in a row without answering you, so I stopped. Tell me how you would like to go on.",
    default: MODEL_CALL_FAILED,
  },
  brakes: {
    repeatedFailure: `${REPEATED_FAILURE}your last {count} calls failed with the same error: {latest}. Trying again will not change it. Take a different approach, or if nothing you can do changes it, report the block with report_blocked.`,
    repeatedCheckFailureEnd: "{check} failed {count} times in a row",
    blockedRule:
      "If the same thing fails twice for a reason you cannot change, stop and report it with report_blocked instead of trying again. A refusal that says trying again will not help is such a reason.",
  },
  childEnded: {
    lead: HUB_NOTE_LEAD,
    completed:
      "The {plugin}'s {action} finished in run {runId}. Its reply:\n\n{output}",
    failed: `The {plugin}'s {action} stopped before finishing.\n\n${CHILD_FAILED}`,
    failedBy: {
      "model-unauthorized": `The work stopped because your model provider rejected its sign-in. Reconnect the provider in Settings, Providers, then send your request again.\n\n${CHILD_FAILED}`,
    },
    cancelled:
      "The {plugin}'s {action} was stopped.\n\nThe {plugin} {action} action in run {runId} was stopped before finishing, so no result is coming from it.",
    presents:
      "To show this to the person, open the screen that fits with execute; Builder fills in the newest version itself: {presents}.",
  },
};
