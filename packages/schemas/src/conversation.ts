import { type } from "arktype";

/** The name of the tool an agent calls to ask a person questions. */
export const QUESTION_TOOL_NAME = "question";

/**
 * One prompt for a person. `options` may be empty for a free-text prompt, which then needs
 * `custom`; `multiple` allows several picks; `custom` lets the person type their own answer.
 */
const QuestionPrompt = type({
  question: "0 < string <= 500",
  header: "0 < string <= 100",
  options: type({
    "+": "reject",
    label: "0 < string <= 200",
    description: "string <= 500",
  })
    .array()
    .atMostLength(8),
  multiple: "boolean = false",
  custom: "boolean = true",
}).narrow((prompt, ctx) => {
  if (prompt.options.length === 0 && !prompt.custom)
    return ctx.mustBe("a question with options or a typed answer");
  const labels = prompt.options.map((option) => option.label);
  const repeated = labels.find((label, i) => labels.indexOf(label) !== i);
  if (repeated !== undefined)
    return ctx.mustBe(
      `a question whose option labels differ; "${repeated}" appears more than once`,
    );
  return true;
});

/** The arguments of a `question` call, as the model writes them. */
export const QuestionArguments = type({
  "+": "reject",
  questions: QuestionPrompt.onUndeclaredKey("reject")
    .array()
    .atLeastLength(1)
    .atMostLength(5),
});
export type QuestionArguments = typeof QuestionArguments.infer;

/** One prompt as it was asked, with the id the person's answer names it by. */
export const AskedPrompt = QuestionPrompt.and({
  id: "string > 0",
}).onUndeclaredKey("reject");
export type AskedPrompt = typeof AskedPrompt.infer;

/**
 * A screen a call waits on instead of prompts: a plugin, one of its actions, and the input the
 * person's interface draws. `questions` is ruled out so the union with prompts, whose defaults
 * are morphs, can tell the two apart.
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
 * A waiting `question` call as people see it: each prompt carries the id the asking tool gave it,
 * and the person's answer names those ids. A screen is kept as it was asked.
 */
export const AskedQuestion = type({
  "+": "reject",
  questions: AskedPrompt.array().atLeastLength(1).atMostLength(5),
}).or(QuestionScreen);
export type AskedQuestion = typeof AskedQuestion.infer;

/**
 * What a person sends back to a question: an answer per question id, or a reply they typed
 * instead. It becomes the `question` call's result. A screen is answered with its output, or a
 * reply.
 */
export const QuestionAnswer = type({
  "+": "reject",
  answers: "Record<string, (string > 0)[]>",
})
  .or({ "+": "reject", reply: "string > 0" })
  .or({ "+": "reject", output: "Record<string, unknown>" });
export type QuestionAnswer = typeof QuestionAnswer.infer;

/**
 * What a person gives the hub for a question: a {@link QuestionAnswer} whose answers may come with
 * `details`, their own words beside the answer to a question, by the same id. The run receives
 * {@link deliveredAnswer} of it, so the asking agent reads one shape.
 */
export const GivenQuestionAnswer = QuestionAnswer.or({
  "+": "reject",
  answers: "Record<string, (string > 0)[]>",
  details: "Record<string, string > 0>",
});
export type GivenQuestionAnswer = typeof GivenQuestionAnswer.infer;

/** The answer a run receives for what a person gave: each question's details follow its picks. */
export function deliveredAnswer(given: GivenQuestionAnswer): QuestionAnswer {
  if (!("details" in given)) return given;
  const { answers, details } = given;
  return {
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
 * What the asking agent reads of a person's answers: each question it asked that was answered, in
 * the order it asked them, beside the picks, so the answer reads without the ids the hub gave.
 */
export const AgentQuestionAnswer = type({
  "+": "reject",
  answers: type({
    "+": "reject",
    question: "string",
    answer: "string[]",
  }).array(),
});
export type AgentQuestionAnswer = typeof AgentQuestionAnswer.infer;

/** The answers by question id as the agent reads them, in the order the questions were asked. */
export function agentAnswer(
  asked: readonly AskedPrompt[],
  given: { readonly answers: Readonly<Record<string, readonly string[]>> },
): AgentQuestionAnswer {
  return {
    answers: asked.flatMap((prompt) => {
      const picked = Object.hasOwn(given.answers, prompt.id)
        ? given.answers[prompt.id]
        : undefined;
      return picked === undefined
        ? []
        : [{ question: prompt.question, answer: [...picked] }];
    }),
  };
}

/** The answers by question id again, from what the agent read: each entry is the next asked question it names. */
export function answersById(
  asked: readonly AskedPrompt[],
  read: AgentQuestionAnswer,
): { answers: Record<string, string[]> } {
  const answers: Record<string, string[]> = {};
  let next = 0;
  for (const entry of read.answers) {
    const at = asked.findIndex(
      (prompt, index) => index >= next && prompt.question === entry.question,
    );
    if (at === -1) continue;
    answers[asked[at]!.id] = entry.answer;
    next = at + 1;
  }
  return { answers };
}

// The person's message as the web sends it. The hub stamps who sent it and which run takes it, so
// the body carries neither.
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

// Every note the hub mails a run on the person's behalf starts with this, so neither the coordinator
// nor the conversation takes it for words the person wrote. A note the person sees has its plain
// line first and the coordinator's detail after a blank line, as the conversation shows only the line.
export const HUB_NOTE_LEAD = "Hub note, not from the person: ";

export const maxTurnText = 20000;

export function clippedTurnText(text: string) {
  const clipped = text.slice(0, maxTurnText);
  // A cut between the halves of a surrogate pair would leave half a character.
  return /[\uD800-\uDBFF]$/.test(clipped) ? clipped.slice(0, -1) : clipped;
}

export const ConversationReceipt = type({
  runId: "string",
  messageId: "string",
});
export type ConversationReceipt = typeof ConversationReceipt.infer;
const turnText = type("string > 0").atMostLength(maxTurnText);
// A participant turn is an assignment to or a result from a child run of the coordinator;
// `sender` names its role or run.
const conversationTextTurn = type({
  role: "'person' | 'assistant'",
  text: turnText,
  at: "number",
}).or({
  role: "'participant'",
  sender: "string > 0",
  text: turnText,
  at: "number",
});
export const maxConversationTurns = 2000;
const turnList = conversationTextTurn
  .array()
  .atMostLength(maxConversationTurns);
// One child run's exchange with the coordinator: its assignment and its result. What the person
// says is in `turns`.
const conversationThread = type({
  id: "string > 0",
  participants: type("string > 0").array(),
  turns: turnList,
});
/**
 * A gate a coordinator run waits on, as prompt questions or a screen, each answered in its own way.
 * `gateRef` is the gate's ref id (`gateRefId`), which the web sends back with the answer.
 */
const promptQuestion = type({
  at: "number",
  gateRef: "string",
  asked: AskedQuestion.exclude(QuestionScreen),
}).and(
  type({ status: "'open' | 'closed'" }).or({
    status: "'answered'",
    answer: QuestionAnswer.exclude({ output: "unknown" }),
  }),
);
const screenQuestion = type({
  at: "number",
  gateRef: "string",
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
    gateRef: question.gateRef,
    asked: question.asked,
    status: "answered",
    answer,
  });
  if (answered instanceof type.errors)
    throw new Error(
      `Question ${question.gateRef} got an answer that does not fit it: ${answered.summary}`,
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
  "threads?": conversationThread.array(),
  questions: conversationQuestion.array(),
});
export type ConversationEvents = typeof ConversationEvents.infer;
export type ConversationTextTurn = typeof conversationTextTurn.infer;
export type ConversationThread = typeof conversationThread.infer;
