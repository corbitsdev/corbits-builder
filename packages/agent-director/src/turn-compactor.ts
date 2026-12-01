import type {
  Compactor,
  ContentBlock,
  ConversationTurn,
} from "@intx/types/runtime";

export const DROP_DEGENERATE = "@corbits-builder/drop-degenerate-turn";

// How the director's notes open: on a held reply, and on calls failing the same way. The compactor
// finds a note in the compaction's reason by its opening, and the director reads a turn that opens
// with one as part of the same task.
export const HELD_REPLY =
  "Builder held your reply, so no one has read it yet: ";
export const REPEATED_FAILURE =
  "Builder noticed your calls failing the same way: ";
const NOTE_LEADS = [HELD_REPLY, REPEATED_FAILURE];

/** The text of a turn's or tool result's blocks, joined. */
export function textOf(blocks: readonly ContentBlock[]): string {
  return blocks
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");
}

/** Whether a text is one of the director's notes rather than a task the agent was handed. */
export function isDirectorNote(text: string): boolean {
  return NOTE_LEADS.some((lead) => text.startsWith(lead));
}

function directorNote(trigger: string): string | undefined {
  const at = NOTE_LEADS.map((lead) => trigger.indexOf(lead)).find(
    (index) => index !== -1,
  );
  if (at === undefined) return undefined;
  return trigger.slice(at);
}

// Anthropic refuses to continue from an assistant turn ("does not support assistant message
// prefill"), so an unaccepted turn is dropped first. A held reply stays instead, answered by the
// director's note, so the agent continues knowing why. A note after tool results joins their turn.
/**
 * Removes a final assistant turn without a tool call so the next inference samples again; for a
 * director's note, appends it at the end.
 */
export const dropDegenerateTurn: Compactor = {
  name: DROP_DEGENERATE,
  version: "6",
  apply: async (turns: ConversationTurn[], { trigger }) => {
    const last = turns.at(-1);
    const note = directorNote(trigger);
    const drop =
      note === undefined &&
      last?.role === "assistant" &&
      !last.content.some((block) => block.type === "tool_call");
    let output = turns;
    if (drop) output = turns.slice(0, -1);
    if (note !== undefined && last?.role === "user") {
      output = [
        ...turns.slice(0, -1),
        { ...last, content: [...last.content, { type: "text", text: note }] },
      ];
    } else if (note !== undefined) {
      output = [
        ...turns,
        {
          role: "user",
          content: [{ type: "text", text: note }],
          timestamp: Date.now(),
        },
      ];
    }
    let reason = "director note";
    if (note === undefined) reason = "unaccepted turn";
    let droppedChars = 0;
    if (drop) droppedChars = JSON.stringify(last.content).length;
    return {
      output,
      record: {
        strategy: DROP_DEGENERATE,
        version: "6",
        parameters: {},
        reason,
        decisions: { droppedChars },
      },
    };
  },
};
