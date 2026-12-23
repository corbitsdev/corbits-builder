import { type } from "arktype";

const QuestionPrompt = type({
  question: "string > 0",
  header: "string > 0",
  options: type({
    "+": "reject",
    label: "string > 0",
    description: "string",
  }).array(),
  multiple: "boolean = false",
  custom: "boolean = true",
}).narrow((prompt, ctx) => {
  if (prompt.options.length === 0 && !prompt.custom) {
    return ctx.mustBe("a question with options or a typed answer");
  }
  const labels = prompt.options.map((option) => option.label);
  const repeated = labels.find((label, i) => labels.indexOf(label) !== i);
  if (repeated !== undefined) {
    return ctx.mustBe(
      `a question whose option labels differ; "${repeated}" appears more than once`,
    );
  }
  return true;
});

/** The name of the tool an agent calls to ask a person questions. */
export const QUESTION_TOOL_NAME = "question";

/**
 * A screen the host parks a call on instead of prompts: a plugin, one of its
 * actions, and the input the person's interface draws. `questions` is ruled out
 * so the union with prompts, whose defaults are morphs, can tell the two apart.
 */
export const QuestionScreen = type({
  "+": "reject",
  plugin: "string > 0",
  action: "string > 0",
  input: "Record<string, unknown>",
  "questions?": "never",
});
export type QuestionScreen = typeof QuestionScreen.infer;

/**
 * A paused `question` call as people see it: each prompt carries the id the
 * runtime gave it, and the person's answer names those ids.
 * A screen is kept as the host asked it.
 */
export const AskedQuestion = type({
  "+": "reject",
  questions: QuestionPrompt.and({ id: "string > 0" })
    .onUndeclaredKey("reject")
    .array()
    .atLeastLength(1),
}).or(QuestionScreen);
export type AskedQuestion = typeof AskedQuestion.infer;

// The artifact ids of the files attached beside an answer, already uploaded as materials.
const Attached = { "attachments?": "(string > 0)[]" } as const;

/**
 * What a person sends back to a parked question: an answer per question id,
 * or a reply they typed instead. A screen is answered with its output, or a reply.
 * Any of them may come with attached files.
 */
export const QuestionAnswer = type({
  "+": "reject",
  answers: "Record<string, (string > 0)[]>",
  ...Attached,
})
  .or({ "+": "reject", reply: "string > 0", ...Attached })
  .or({ "+": "reject", output: "Record<string, unknown>", ...Attached });
export type QuestionAnswer = typeof QuestionAnswer.infer;

/**
 * What a person gives the server for a parked question: a {@link QuestionAnswer},
 * whose answers may come with `details`, their own words beside the answer to
 * a question, by the same id.
 */
export const GivenQuestionAnswer = QuestionAnswer.or({
  "+": "reject",
  answers: "Record<string, (string > 0)[]>",
  details: "Record<string, string > 0>",
  ...Attached,
});
export type GivenQuestionAnswer = typeof GivenQuestionAnswer.infer;

/**
 * The answer a run receives for what a person gave: each question's details
 * follow what was picked for it, as the last of its answers.
 */
export function deliveredAnswer(given: GivenQuestionAnswer): QuestionAnswer {
  if (!("details" in given)) return given;
  const { answers, details, ...attached } = given;
  return {
    ...attached,
    answers: Object.fromEntries(
      Object.entries(answers).map(([id, picked]) => {
        const added = Object.hasOwn(details, id)
          ? (details[id]?.trim() ?? "")
          : "";
        return [id, added === "" ? picked : [...picked, added]];
      }),
    ),
  };
}

/**
 * A person's words as delivered to the project session: LF line breaks, no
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

// Every note the server delivers to the coordinator on the person's behalf starts with this, so
// neither the coordinator nor the conversation takes it for words the person wrote.
export const BUILDER_NOTE_LEAD = "Builder note, not from the person: ";

// The lead of the opening message the server sends a newly imported project's coordinator on the
// person's behalf; the conversation shows that message as a divider.
export const IMPORTED_PROJECT_LEAD =
  "I imported this project from a file. Tell me in a few plain sentences what its documents establish and what comes next.";

// The lead of the opening message of a project made from code that has no brief or requirements yet;
// the conversation shows it as a divider too.
export const EXISTING_CODE_LEAD =
  "This project starts from code that already exists, in app/. Read it first: its README, manifests, source, tests and docs, and any documents already filed. Then write the problem brief, and after it the product requirements, from what the code establishes. Mark what you inferred, and put each to me for approval. Don't change the code, and don't ask me what it already answers. Finish by telling me in a few plain sentences what the project is and what comes next.";

// The server tells the coordinator where the person's attached files are on a line before their
// words. The model reads the line; the conversation shows the files, not the line.
const ATTACHED_LEAD = "[The person attached ";

export const attachedNote = (paths: readonly string[]) =>
  `${ATTACHED_LEAD}${paths.join(", ")}]`;

/** A person's turn split into the files the server's line names, by file name, and their own words. */
export function attachedFiles(text: string): {
  names: string[];
  words: string;
} {
  const end = text.indexOf("]");
  if (!text.startsWith(ATTACHED_LEAD) || end === -1)
    return { names: [], words: text };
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

export const maxConversationTurns = 2000;

export const ConversationMessageItem = type({
  "+": "reject",
  seq: "number.integer > 0",
  role: "'person' | 'assistant'",
  text: type("string > 0").atMostLength(maxTurnText),
  at: "string > 0",
});
export type ConversationMessageItem = typeof ConversationMessageItem.infer;

const promptQuestion = type({
  questionId: "string > 0",
  seq: "number.integer > 0",
  at: "string > 0",
  asked: AskedQuestion.exclude(QuestionScreen),
}).and(
  type({ status: "'open' | 'withdrawn'" }).or({
    status: "'answered'",
    answer: QuestionAnswer.exclude({ output: "unknown" }),
    "answeredAt?": "string > 0",
  }),
);

const screenQuestion = type({
  questionId: "string > 0",
  seq: "number.integer > 0",
  at: "string > 0",
  asked: QuestionScreen,
}).and(
  type({ status: "'open' | 'withdrawn'" }).or({
    status: "'answered'",
    answer: QuestionAnswer.exclude({ answers: "unknown" }),
    "answeredAt?": "string > 0",
  }),
);

export const ConversationQuestion = promptQuestion.or(screenQuestion);
export type ConversationQuestion = typeof ConversationQuestion.infer;
export type PromptQuestion = typeof promptQuestion.infer;
export type ScreenQuestion = typeof screenQuestion.infer;

export const showsScreen = (
  question: ConversationQuestion,
): question is ScreenQuestion => "plugin" in question.asked;

/** `question` with `answer`, which must answer what it asked. */
export function answeredWith(
  question: ConversationQuestion,
  answer: QuestionAnswer,
  answeredAt?: string,
): ConversationQuestion {
  const answered = ConversationQuestion({
    questionId: question.questionId,
    seq: question.seq,
    at: question.at,
    asked: question.asked,
    status: "answered",
    answer,
    ...(answeredAt !== undefined ? { answeredAt } : {}),
  });
  if (answered instanceof type.errors)
    throw new Error(
      `Question ${question.questionId} got an answer that does not fit it: ${answered.summary}`,
    );
  return answered;
}

export const PendingDocumentApproval = type({
  "+": "reject",
  artifactId: "string > 0",
  kind: "string > 0",
  title: "string > 0",
  version: "number.integer > 0",
  gated: "boolean",
  "summary?": "string > 0",
});
export type PendingDocumentApproval = typeof PendingDocumentApproval.infer;

export const ConversationStatus = type(
  "'working' | 'question' | 'idle' | 'error'",
);
export type ConversationStatus = typeof ConversationStatus.infer;

export const ActiveRun = type({
  "+": "reject",
  runId: "string > 0",
  role: "string > 0",
  startedAt: "string > 0",
});
export type ActiveRun = typeof ActiveRun.infer;

export const ProjectConversation = type({
  "+": "reject",
  messages: ConversationMessageItem.array().atMostLength(maxConversationTurns),
  questions: ConversationQuestion.array(),
  pendingDocumentApproval: PendingDocumentApproval.or("null"),
  status: ConversationStatus,
  activeRun: ActiveRun.or("null"),
  seq: "number.integer >= 0",
  "error?": "string > 0",
  "errorCode?": "string > 0",
});
export type ProjectConversation = typeof ProjectConversation.infer;

export const SendMessageBody = type({
  "+": "reject",
  content: "string",
});
export type SendMessageBody = typeof SendMessageBody.infer;

export const SendMessageReceipt = type({
  "+": "reject",
  seq: "number.integer > 0",
  at: "string > 0",
});
export type SendMessageReceipt = typeof SendMessageReceipt.infer;

export const AnswerQuestionBody = type({
  "+": "reject",
  questionId: "string > 0",
  answer: GivenQuestionAnswer,
});
export type AnswerQuestionBody = typeof AnswerQuestionBody.infer;

export const AnswerQuestionReceipt = type({
  "+": "reject",
  questionId: "string > 0",
});
export type AnswerQuestionReceipt = typeof AnswerQuestionReceipt.infer;
