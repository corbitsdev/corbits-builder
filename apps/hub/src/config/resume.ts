import {
  HUB_NOTE_LEAD,
  showsScreen,
  type ConversationQuestion,
  type ConversationTextTurn,
  type ScreenQuestion,
} from "@corbits-builder/schemas/conversation";
import type { ApprovalDecision } from "@intx/types/signals";
import { IMPORTED_PROJECT_LEAD } from "./import.ts";
import {
  PLUGIN_HINT_END,
  PLUGIN_HINT_LEAD,
} from "@corbits-builder/plugin-host/text";

// A new or resumed coordinator starts with no history. The hub holds what it needs—standing
// preferences on every first turn, plus earlier session context when resuming—and delivers it
// with the person's first message to that run.
const RESUME_CONTEXT_LEAD =
  "Background: this project's conversation continues from an earlier session. This is where it stood, not a new request.";
const PREFERENCE_CONTEXT_LEAD =
  "Background: the person's standing settings for how they want to work (what they say in the conversation takes precedence).";
const RESUME_CONTEXT_END = "\n\nThe person's new message:\n\n";

// An opening the hub mailed on the person's behalf, which conversations kept from before the held
// resume context still hold; it is never the person's own words.
const LEGACY_RESUME_OPENING = "I'm picking this project back up.";

// Sent by the hub, never shown to the person, when a coordinator on an outdated version was replaced
// as it started a writer: its writer did not start, and the person is not waiting to be asked.
const HANDOFF_LEAD = `${HUB_NOTE_LEAD}Builder moved this project to a new version`;
export const HANDOFF_OPENING = `${HANDOFF_LEAD} as you were starting a specialist, so it did not start. Check what the project holds and where its plan stands, start what the work needs next, and carry on without mentioning the move.`;

const UPGRADED_CONTEXT_NOTE =
  "Builder updated to a newer version since the earlier session. Previous workflow steps, screens, and questions may have changed. Treat earlier messages only as product goals and preferences, follow current actions and workflow steps rather than earlier version counts or process instructions, check the project's filed documents and current plan, and carry on without repeating retired flows.";

const TURN_CHARS = 2_000;
const CONTEXT_CHARS = 16_000;
// Cap a single multi-question batch below half of CONTEXT_CHARS so it never evicts earlier turns.
const MAX_QUESTION_BATCH_CHARS = Math.floor(CONTEXT_CHARS / 2);

const clip = (text: string, limit = TURN_CHARS) =>
  text.length > limit ? text.slice(0, limit) + " [clipped]" : text;

const turnLine = ({ role, text }: ConversationTextTurn): string => {
  if (role === "assistant") return "You: " + clip(text);
  if (text.startsWith(IMPORTED_PROJECT_LEAD))
    return "The project was imported from a file.";
  if (text.startsWith(HUB_NOTE_LEAD)) return clip(text);
  return "Person: " + clip(text);
};

// The coordinator's text replies never hold its questions: they and the person's answers live only
// in the run log, so they are stated here or a resumed coordinator re-decides what was settled.
function questionLine(question: ConversationQuestion): string {
  if (showsScreen(question)) return screenLine(question);
  const { asked } = question;
  const prompts = asked.questions.map((item) => item.question).join(" / ");
  switch (question.status) {
    case "open":
    case "closed":
      return clip(
        `You asked: ${prompts} / Left unanswered: ask it again rather than assume an answer.`,
      );
    case "answered": {
      const { answer } = question;
      if ("reply" in answer)
        return clip(
          `You asked: ${prompts} / Person replied instead: ${answer.reply}`,
        );
      const { answers } = answer;
      const joined = asked.questions
        .map(({ id, question: prompt }) => {
          const given = answers[id];
          return clip(
            given === undefined || given.length === 0
              ? `You asked: ${prompt} / Left unanswered: ask it again rather than assume an answer.`
              : `You asked: ${prompt} / Person answered: ${given.join(", ")}`,
          );
        })
        .join("\n");
      return clip(joined, MAX_QUESTION_BATCH_CHARS);
    }
    default:
      return question satisfies never;
  }
}

function screenLine(question: ScreenQuestion): string {
  const shown = `You showed the person ${question.asked.plugin} ${question.asked.action}`;
  if (question.status !== "answered")
    return clip(
      `${shown} / Left unanswered: show it again rather than assume an answer.`,
    );
  const { answer } = question;
  if ("reply" in answer)
    return clip(`${shown} / Person replied instead: ${answer.reply}`);
  return clip(`${shown} / Person answered: ${JSON.stringify(answer.output)}`);
}

// Across a version upgrade, drop old assistant turns and unanswered questions so the new
// coordinator never replays retired flows. Once documents are filed, drop prior Q&A too; before
// any document is filed, keep non-screen answered questions so intake answers are not lost.
function historyForResume(input: {
  turns: readonly ConversationTextTurn[];
  questions: readonly ConversationQuestion[];
  upgraded: boolean;
  hasFiledDocs: boolean;
}) {
  if (!input.upgraded)
    return { turns: input.turns, questions: input.questions };
  return {
    turns: input.turns.filter(
      (turn) => turn.role === "person" && !turn.text.startsWith(HUB_NOTE_LEAD),
    ),
    questions: input.hasFiledDocs
      ? []
      : input.questions.filter(
          (question) =>
            question.status === "answered" && !showsScreen(question),
        ),
  };
}

/** The held context for a coordinator's first mail, or undefined when there is nothing to carry. */
export function resumeContext(state: {
  turns: readonly ConversationTextTurn[];
  questions: readonly ConversationQuestion[];
  awaiting: readonly string[];
  withApp: boolean;
  preferenceGuidance?: readonly string[];
  upgraded?: boolean;
  filedArtifacts?: readonly {
    title: string;
    kind: string;
    version: number;
  }[];
}): string | undefined {
  const upgraded = state.upgraded === true;
  const filed = upgraded ? (state.filedArtifacts ?? []) : [];
  const { turns, questions } = historyForResume({
    turns: state.turns,
    questions: state.questions,
    upgraded,
    hasFiledDocs: filed.length > 0,
  });
  const said = [
    ...turns.map((turn) => ({ at: turn.at, line: turnLine(turn) })),
    ...questions.map((question) => ({
      at: question.at,
      line: questionLine(question),
    })),
  ].sort((left, right) => left.at - right.at);
  const lines: string[] = [];
  let size = 0;
  for (let index = said.length - 1; index >= 0; index -= 1) {
    const { line } = said[index]!;
    size += line.length;
    if (size > CONTEXT_CHARS) break;
    lines.unshift(line);
  }
  const preferenceLines = (state.preferenceGuidance ?? []).map(
    (line) => "- " + line,
  );
  const sections: string[] = [];
  if (upgraded) sections.push(UPGRADED_CONTEXT_NOTE);
  if (filed.length > 0) {
    const names = filed
      .map((item) => `${item.title} (${item.kind}, v${item.version})`)
      .join(", ");
    sections.push(`Filed documents already in the project: ${names}.`);
  }
  if (state.awaiting.length > 0)
    sections.push(
      `Still waiting for the person's approval: ${state.awaiting.join(", ")}.`,
    );
  if (state.withApp)
    sections.push(
      "The project's code is already built and filed as the app document; a change to it can be made directly.",
    );
  if (lines.length > 0) {
    const heading = upgraded
      ? "Earlier person messages, oldest first:\n\n"
      : "Earlier conversation, oldest first:\n\n";
    sections.push(heading + lines.join("\n\n"));
  }
  if (sections.length === 0) {
    return preferenceLines.length > 0
      ? [PREFERENCE_CONTEXT_LEAD, preferenceLines.join("\n")].join("\n")
      : undefined;
  }
  if (preferenceLines.length > 0) {
    sections.unshift(
      "How the person wants to work (what they say in the conversation takes precedence):\n" +
        preferenceLines.join("\n"),
    );
  }
  return [RESUME_CONTEXT_LEAD, ...sections].join("\n\n");
}

export const resumeMessage = (context: string | undefined, message: string) =>
  context === undefined ? message : context + RESUME_CONTEXT_END + message;

/** The person's approval decision as a resumed coordinator reads it. */
export function approvalDecisionLine({
  outcome,
  message,
}: ApprovalDecision): string {
  const decided = outcome === "approved" ? "Approved" : "Rejected";
  // A blank note is no note: the line ends at the decision, not at a dangling colon.
  const note = message?.trim();
  if (note === undefined || note === "") return `${decided} a request.`;
  return `${decided} a request: ${note}`;
}

/** A person-sent turn without the held resume context or plugin hint, or undefined for a hub-written opening. */
export function withoutResumeContext(text: string): string | undefined {
  if (text.startsWith(LEGACY_RESUME_OPENING)) return undefined;
  let message = text;
  if (
    text.startsWith(RESUME_CONTEXT_LEAD) ||
    text.startsWith(PREFERENCE_CONTEXT_LEAD)
  ) {
    const end = text.lastIndexOf(RESUME_CONTEXT_END);
    // Delivered text is trimmed, so a blank new message leaves the marker without its blank line.
    if (end === -1)
      return text.endsWith(RESUME_CONTEXT_END.trimEnd()) ? "" : text;
    message = text.slice(end + RESUME_CONTEXT_END.length);
  }
  const hint = message.lastIndexOf(PLUGIN_HINT_LEAD);
  if (hint !== -1 && message.endsWith(PLUGIN_HINT_END))
    message = message.slice(0, hint);
  return message.startsWith(HANDOFF_LEAD) ? undefined : message;
}
