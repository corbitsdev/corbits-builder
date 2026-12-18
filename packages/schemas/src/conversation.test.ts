import { type } from "arktype";
import { expect, test } from "bun:test";
import {
  AnswerQuestionBody,
  AskedQuestion,
  answeredWith,
  clippedTurnText,
  deliveredAnswer,
  deliveredText,
  maxTurnText,
  ConversationQuestion,
  ProjectConversation,
} from "./conversation.ts";

const promptQuestion = (count = 1) => ({
  questions: Array.from({ length: count }, (_, i) => ({
    id: `q${String(i + 1)}`,
    question: `Question ${String(i + 1)}?`,
    header: `Topic ${String(i + 1)}`,
    options: [
      { label: "Option A", description: "First option" },
      { label: "Option B", description: "Second option" },
    ],
  })),
});

test("AskedQuestion allows long text, more than 8 options, and more than 5 items without silent caps", () => {
  const large = {
    questions: Array.from({ length: 7 }, (_, i) => ({
      id: `q${String(i + 1)}`,
      question: "A".repeat(800),
      header: "H".repeat(150),
      options: Array.from({ length: 12 }, (__, j) => ({
        label: `Choice ${String(j + 1)} ${"L".repeat(220)}`,
        description: "D".repeat(700),
      })),
      multiple: false,
      custom: true,
    })),
  };
  const parsed = AskedQuestion(large);
  expect(parsed).not.toBeInstanceOf(type.errors);
});

test("AskedQuestion rejects duplicate option labels and unanswerable prompts", () => {
  const duplicate = AskedQuestion({
    questions: [
      {
        id: "q1",
        question: "Pick one",
        header: "Choice",
        options: [
          { label: "Same", description: "One" },
          { label: "Same", description: "Two" },
        ],
      },
    ],
  });
  expect(duplicate).toBeInstanceOf(type.errors);

  const unanswerable = AskedQuestion({
    questions: [
      {
        id: "q1",
        question: "Pick one",
        header: "Choice",
        options: [],
        custom: false,
      },
    ],
  });
  expect(unanswerable).toBeInstanceOf(type.errors);
});

test("answeredWith attaches valid answers and rejects mismatched answer shapes", () => {
  const open = ConversationQuestion.assert({
    questionId: "q-1234",
    seq: 2,
    at: "2026-01-01T00:00:00.000Z",
    asked: promptQuestion(1),
    status: "open",
  });
  const settled = answeredWith(
    open,
    { answers: { q1: ["Option A"] } },
    "2026-01-01T00:01:00.000Z",
  );
  expect(settled.status).toBe("answered");
  if (settled.status !== "answered") throw new Error("expected answered");
  expect(settled.answer).toEqual({ answers: { q1: ["Option A"] } });
  expect(settled.answeredAt).toBe("2026-01-01T00:01:00.000Z");
  expect(() => answeredWith(open, { output: { wrong: true } })).toThrow();
});

test("ProjectConversation validates Core-backed conversation state and pendingDocumentApproval", () => {
  const state = ProjectConversation({
    messages: [
      {
        seq: 1,
        role: "person",
        text: "Build a dashboard",
        at: "2026-01-01T00:00:00.000Z",
      },
    ],
    questions: [
      {
        questionId: "q-old",
        seq: 2,
        at: "2026-01-01T00:00:05.000Z",
        asked: AskedQuestion.assert(promptQuestion(1)),
        status: "withdrawn",
      },
      {
        questionId: "q-new",
        seq: 4,
        at: "2026-01-01T00:00:10.000Z",
        asked: {
          plugin: "designer",
          action: "design-application",
          input: {},
        },
        status: "open",
      },
    ],
    pendingDocumentApproval: {
      artifactId: "a-123",
      kind: "build_plan",
      title: "Build Plan",
      version: 2,
      gated: true,
    },
    status: "question",
    activeRun: null,
    seq: 4,
  });
  expect(state).not.toBeInstanceOf(type.errors);

  const errored = ProjectConversation({
    messages: [],
    questions: [],
    pendingDocumentApproval: null,
    status: "error",
    activeRun: null,
    seq: 5,
    error: "openai 401: Unauthorized",
    errorCode: "unauthorized",
  });
  expect(errored).not.toBeInstanceOf(type.errors);
  expect(
    ProjectConversation({
      messages: [],
      questions: [],
      pendingDocumentApproval: null,
      status: "error",
      activeRun: null,
      seq: 5,
      errorCode: "",
    }),
  ).toBeInstanceOf(type.errors);

  const answerBody = AnswerQuestionBody({
    questionId: "q-new",
    answer: { output: { path: "inspiration", ideas: "Clean editorial look" } },
  });
  expect(answerBody).not.toBeInstanceOf(type.errors);
});

test("a 200,000-space run inside a line stays while the line's trailing blanks go", () => {
  const middle = " ".repeat(200_000);
  expect(deliveredText(`a${middle}b   \t \r\n`)).toBe(`a${middle}b`);
});

test("a turn clipped at its limit never keeps half of an emoji", () => {
  const clipped = clippedTurnText(`${"a".repeat(maxTurnText - 1)}😀`);
  expect(clipped.length).toBe(maxTurnText - 1);
  expect(clipped.endsWith("a")).toBe(true);
});

test("a run receives each question's details after its picks, and never a blank or inherited one", () => {
  expect(
    deliveredAnswer({
      answers: { a: ["Yes"], b: ["No"], c: ["Maybe"] },
      details: { a: "  only on weekdays  ", b: "   " },
      attachments: ["a-1234567890ab"],
    }),
  ).toEqual({
    answers: { a: ["Yes", "only on weekdays"], b: ["No"], c: ["Maybe"] },
    attachments: ["a-1234567890ab"],
  });
});
