import { expect, test } from "bun:test";
import { type } from "arktype";
import {
  AskedQuestion,
  answeredWith,
  clippedTurnText,
  deliveredAnswer,
  deliveredText,
  maxTurnText,
  type ConversationQuestion,
} from "./conversation.ts";

const audience = {
  questions: [
    {
      id: "q-audience",
      header: "Audience",
      question: "Who is it for?",
      options: [{ label: "Small teams", description: "" }],
      multiple: false,
      custom: false,
    },
  ],
};
const screen = { plugin: "coder", action: "pick", input: { choices: 2 } };
const open = (asked: ConversationQuestion["asked"]) =>
  ({
    at: 0,
    gateRef: "run_1~gate_1",
    asked,
    status: "open",
  }) as ConversationQuestion;

test("a prompt with no options and no typed answer is refused", () => {
  const asked = AskedQuestion({
    questions: [
      { id: "q", header: "H", question: "Q?", options: [], custom: false },
    ],
  });
  expect(asked).toBeInstanceOf(type.errors);
});

test("a prompt whose option labels repeat is refused", () => {
  const option = { label: "Same", description: "" };
  const asked = AskedQuestion({
    questions: [
      { id: "q", header: "H", question: "Q?", options: [option, option] },
    ],
  });
  expect(asked).toBeInstanceOf(type.errors);
});

test("a screen parses as a screen, never as prompts", () => {
  expect(AskedQuestion(screen)).toEqual(screen);
});

test("prompts take answers and a screen takes its output, each refused in the other's form", () => {
  const prompts = open(audience);
  const shown = open(screen);
  const picked = { answers: { "q-audience": ["Small teams"] } };
  const output = { output: { choice: 1 } };
  expect(answeredWith(prompts, picked)).toMatchObject({
    status: "answered",
    answer: picked,
  });
  expect(answeredWith(shown, output)).toMatchObject({
    status: "answered",
    answer: output,
  });
  expect(() => answeredWith(prompts, output)).toThrow();
  expect(() => answeredWith(shown, picked)).toThrow();
});

test("a 200,000-space run inside a line stays while the line's trailing blanks go", () => {
  const text = `a${" ".repeat(200_000)}b`;
  expect(deliveredText(`${text}\t \r\n`)).toBe(text);
});

test("a turn clipped at its limit never keeps half of an emoji", () => {
  const text = `${"a".repeat(maxTurnText - 1)}😀 more`;
  expect(clippedTurnText(text)).toBe("a".repeat(maxTurnText - 1));
});

test("a run receives each question's details after its picks, and never a blank or inherited one", () => {
  expect(
    deliveredAnswer({
      answers: { who: ["Teachers"], when: ["Mornings"], toString: ["Yes"] },
      details: { who: "  two per class ", when: "   " },
    }),
  ).toEqual({
    answers: {
      who: ["Teachers", "two per class"],
      when: ["Mornings"],
      toString: ["Yes"],
    },
  });
});
