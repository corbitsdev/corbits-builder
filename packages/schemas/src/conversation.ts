import { type } from "arktype";
import {
  AskedQuestion,
  QUESTION_TOOL_NAME,
  QuestionScreen,
  runQuestions,
} from "@intx/types/runtime-core";
import {
  GivenQuestionAnswer,
  QuestionAnswer,
  deliveredAnswer,
} from "@intx/types/signals";

// The one place Builder names Interchange's question tool and its shapes; the app imports them here.
export {
  AskedQuestion,
  GivenQuestionAnswer,
  QUESTION_TOOL_NAME,
  QuestionAnswer,
  QuestionScreen,
  deliveredAnswer,
};

// These are the native mail request/acceptance and committed-event wire shapes.
// No client-side principal, target run or trigger identity is accepted.
export type ConversationMessage = Readonly<{
  content: string;
  attachments?: ReadonlyArray<
    Readonly<{ mimeType: string; data: string; name?: string }>
  >;
}>;

/**
 * A person's words as mail delivers them and the conversation reads them back: LF line breaks, no
 * spaces or tabs at the end of a line, trimmed.
 */
export const deliveredText = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map(withoutTrailingBlanks)
    .join("\n")
    .trim();

// A scan from the end, since a regex for trailing blanks backtracks quadratically on a long run.
function withoutTrailingBlanks(line: string) {
  let end = line.length;
  while (end > 0 && (line[end - 1] === " " || line[end - 1] === "\t")) end -= 1;
  return line.slice(0, end);
}

// Every note the server mails a run on the person's behalf starts with this, so neither the coordinator
// nor the conversation takes it for words the person wrote. A note the person sees has its plain
// line first and the coordinator's detail after a blank line, as the conversation shows only the line.
export const BUILDER_NOTE_LEAD = "Builder note, not from the person: ";

// The server tells the coordinator where the person's attached files are on a line before their
// words. The model reads the line; the conversation shows the files, not the line.
const ATTACHED_LEAD = "[The person attached ";

export const attachedNote = (paths: readonly string[]) =>
  `${ATTACHED_LEAD}${paths.join(", ")}]`;

/** A person's turn split into the files the server's line names, by file name, and their own words. */
export function attachedFiles(text: string): { names: string[]; words: string } {
  const end = text.indexOf("]");
  if (!text.startsWith(ATTACHED_LEAD) || end === -1) return { names: [], words: text };
  const names = text
    .slice(ATTACHED_LEAD.length, end)
    .split(", ")
    .map((path) => path.slice(path.lastIndexOf("/") + 1));
  return { names, words: text.slice(end + 1).trim() };
}

export const maxTurnText = 20000;

export function clippedTurnText(text: string) {
  const clipped = text.slice(0, maxTurnText);
  // A cut between the halves of a surrogate pair would leave half a character.
  return /[\uD800-\uDBFF]$/.test(clipped) ? clipped.slice(0, -1) : clipped;
}

export const ConversationReceipt = type({
  runId: "string",
  address: "string",
  messageId: "string",
});
export type ConversationReceipt = typeof ConversationReceipt.infer;
const turnText = type("string > 0").atMostLength(maxTurnText);
const conversationTextTurn = type({
  role: "'person' | 'assistant'",
  text: turnText,
  at: "number",
});
export const maxConversationTurns = 2000;
/** The server's refusal of a deploy from a coordinator it is replacing; the replacement redoes it. */
export const coordinatorUpgrading = "coordinator_upgrading";
const turnList = conversationTextTurn
  .array()
  .atMostLength(maxConversationTurns);
/**
 * What the coordinator paused on, as prompt questions or a screen, each answered in its own way;
 * `coordinatorQuestions` decides its status.
 */
const promptQuestion = type({
  at: "number",
  signalName: "string",
  asked: AskedQuestion.exclude(QuestionScreen),
}).and(
  type({ status: "'open' | 'closed'" }).or({
    status: "'answered'",
    answer: QuestionAnswer.exclude({ output: "unknown" }),
  }),
);
const screenQuestion = type({
  at: "number",
  signalName: "string",
  asked: QuestionScreen,
}).and(
  type({ status: "'open' | 'closed'" }).or({
    status: "'answered'",
    answer: QuestionAnswer.exclude({ answers: "unknown" }),
  }),
);
const conversationQuestion = promptQuestion.or(screenQuestion);
export type ConversationQuestion = typeof conversationQuestion.infer;
export type PromptQuestion = typeof promptQuestion.infer;
export type ScreenQuestion = typeof screenQuestion.infer;

export const showsScreen = (
  question: ConversationQuestion,
): question is ScreenQuestion => "plugin" in question.asked;

/** `question` with `answer`, which must answer what it asked. */
export function answeredWith(
  question: ConversationQuestion,
  answer: QuestionAnswer,
): ConversationQuestion {
  const answered = conversationQuestion({
    at: question.at,
    signalName: question.signalName,
    asked: question.asked,
    status: "answered",
    answer,
  });
  if (answered instanceof type.errors)
    throw new Error(
      `Question ${question.signalName} got an answer that does not fit it: ${answered.summary}`,
    );
  return answered;
}
export const ConversationEvents = type({
  runId: "string | null",
  events: type({
    seq: "number",
    type: "string",
    body: "Record<string, unknown>",
  }).array(),
  "turns?": turnList,
  questions: conversationQuestion.array(),
});
export type ConversationEvents = typeof ConversationEvents.infer;

const runEnds = new Set(["RunCompleted", "RunFailed", "RunCancelled"]);

/**
 * A coordinator run's questions as the conversation response carries them, each status as
 * Interchange's {@link runQuestions} decides it, except that a run that has ended or is not `live`
 * (the project's current coordinator run) has no open question, and `at` is in epoch milliseconds.
 */
export function coordinatorQuestions(
  events: ConversationEvents["events"],
  live: boolean,
): ConversationQuestion[] {
  const settled = !live || events.some(({ type: kind }) => runEnds.has(kind));
  return runQuestions(events).flatMap((question): ConversationQuestion[] => {
    const at = Date.parse(question.at);
    const { signalName, asked } = question;
    if (question.status === "answered") {
      const answered = conversationQuestion({
        at,
        signalName,
        asked,
        status: "answered",
        answer: question.answer,
      });
      // As runQuestions closes a question whose answer it cannot read, one answered in the other
      // question kind's form is closed.
      if (!(answered instanceof type.errors)) return [answered];
    }
    const waiting = conversationQuestion({
      at,
      signalName,
      asked,
      status: question.status === "open" && !settled ? "open" : "closed",
    });
    return waiting instanceof type.errors ? [] : [waiting];
  });
}
