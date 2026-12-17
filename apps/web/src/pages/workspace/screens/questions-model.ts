import { useEffect, useRef, useState } from "react";
import type {
  GivenQuestionAnswer,
  PromptQuestion,
} from "@corbits-builder/schemas/conversation";
import { type } from "arktype";
import { useUnsent } from "../../../lib/unsent.ts";
import { wording } from "../../../config.ts";

export type Asked = PromptQuestion["asked"];

export type Question = Asked["questions"][number];

export type Answer = {
  readonly chosen: readonly string[];
  readonly own: string;
  readonly details?: string;
};

export type Progress = {
  readonly step: number;
  readonly answers: readonly Answer[];
};

export type KeyIntent =
  | { kind: "next" }
  | { kind: "forward" }
  | { kind: "back" }
  | { kind: "move"; by: 1 | -1 }
  | { kind: "pick"; index: number }
  | { kind: "pickFocused" };

export type KeyTarget = "option" | "own" | "button" | "other";

export type FacedQuestion = {
  readonly header: string;
  readonly question: string;
  readonly options: readonly Question["options"][number][];
  readonly multiple: boolean;
};

const text = wording.questions;
const recommendedMark = /\s*\(recommended\)\s*$/i;

const SavedProgress = type({
  step: "number.integer >= 0",
  answers: type({
    chosen: "string[]",
    own: "string",
    "details?": "string",
  }).array(),
});

export const progressFor =
  (questions: readonly Question[]) =>
  (saved: unknown): Progress | undefined => {
    const result = SavedProgress(saved);
    return !(result instanceof type.errors) &&
      result.answers.length === questions.length &&
      result.step < questions.length
      ? result
      : undefined;
  };

export const startingProgress = (questions: readonly Question[]): Progress => ({
  step: 0,
  answers: questions.map(() => ({ chosen: [], own: "" })),
});

export type AnswerOptions = {
  readonly cancel?: boolean;
};

export function useAnswer<Draft>(
  key: string,
  read: (saved: unknown) => Draft | undefined,
  onAnswer: (
    answer: GivenQuestionAnswer,
    options?: AnswerOptions,
  ) => Promise<boolean>,
) {
  const [saved, setSaved] = useUnsent(key);
  const parse = (raw: string): Draft | undefined => {
    if (raw === "") return undefined;
    try {
      return read(JSON.parse(raw));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return undefined;
    }
  };
  const draft = parse(saved);
  const unfit = saved !== "" && draft === undefined;
  useEffect(() => {
    if (unfit) setSaved("");
  }, [unfit, setSaved]);
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  return {
    draft,
    change: (next: (current: Draft | undefined) => Draft) =>
      setSaved((raw) => JSON.stringify(next(parse(raw)))),
    sending,
    send: async (answer: GivenQuestionAnswer, options?: AnswerOptions) => {
      if (inFlight.current) return false;
      inFlight.current = true;
      setSending(true);
      try {
        const accepted = await onAnswer(answer, options);
        if (accepted) setSaved("");
        return accepted;
      } finally {
        inFlight.current = false;
        setSending(false);
      }
    },
  };
}

export const isRecommended = (label: string) => recommendedMark.test(label);

export function shownLabel(label: string): string {
  return label.replace(recommendedMark, "");
}

/**
 * A reply sent with files, split into their names and the person's words. The server writes the
 * names on the reply's first line for the model (`settlePickerForMaterials`); the card shows the
 * files instead. A first line whose every name has an extension is taken for that line, so a reply
 * the person began with "Attached" in their own words stays as they wrote it.
 */
export function replyFiles(reply: string): {
  names: string[];
  words: string;
} {
  const match = /^Attached ([^\n]+)(?:\n\n([\s\S]*))?$/.exec(reply);
  const line = match?.[1];
  if (match === null || line === undefined) return { names: [], words: reply };
  const names = line.split(", ");
  if (!names.every((name) => /\.\w+$/.test(name)))
    return { names: [], words: reply };
  return { names, words: (match[2] ?? "").trim() };
}

export function answered(answer: Answer): boolean {
  return answer.chosen.length > 0 || answer.own.trim() !== "";
}

export function chosenOf(
  question: Question,
  answer: Answer,
): readonly string[] {
  return !question.multiple && answer.own.trim() !== "" ? [] : answer.chosen;
}

export function answerLabels(question: Question, answer: Answer): string[] {
  const chosen = chosenOf(question, answer);
  const labels = question.options
    .filter((option) => chosen.includes(option.label))
    .map((option) => option.label);
  const own = answer.own.trim();
  return own === "" ? labels : [...labels, own];
}

export function sentAnswer(
  card: readonly { question: Question; answer: Answer }[],
): GivenQuestionAnswer {
  const sent = {
    answers: Object.fromEntries(
      card.map(({ question, answer }) => [
        question.id,
        answerLabels(question, answer),
      ]),
    ),
  };
  const details = card.flatMap(({ question, answer }) => {
    const words = answer.details?.trim();
    return words === undefined || words === ""
      ? []
      : [[question.id, words] as const];
  });
  return details.length === 0
    ? sent
    : { answers: sent.answers, details: Object.fromEntries(details) };
}

function wordsAnswer(question: Question, started: boolean): boolean {
  return question.options.length === 0 || started;
}

export function withWords(
  question: Question,
  answer: Answer,
  words: string,
  started: boolean,
): Answer | undefined {
  if (chosenOf(question, answer).length > 0)
    return { ...answer, details: words };
  if (wordsAnswer(question, started)) return { chosen: [], own: words };
  return undefined;
}

export function boxPlaceholder(
  question: Question,
  picked: readonly string[],
  started: boolean,
): string | undefined {
  if (picked.length > 0)
    return text.addDetails(picked.map(shownLabel).join(", "));
  if (wordsAnswer(question, started)) return text.typed;
  return undefined;
}

export function pick(
  question: Question,
  answer: Answer,
  index: number,
): Answer {
  const value = question.options[index]?.label;
  if (value === undefined) return answer;
  if (!question.multiple)
    return {
      chosen: chosenOf(question, answer).includes(value) ? [] : [value],
      own: "",
    };
  return {
    ...answer,
    chosen: answer.chosen.includes(value)
      ? answer.chosen.filter((item) => item !== value)
      : [...answer.chosen, value],
    own: "",
  };
}

export function enterAnswer(
  question: Question,
  answer: Answer,
  focused: number,
): Answer {
  const aimed = question.options[focused]?.label;
  if (
    question.multiple ||
    answer.own.trim() !== "" ||
    aimed === undefined ||
    answer.chosen.includes(aimed)
  )
    return answer;
  return pick(question, answer, focused);
}

export function keyIntent(
  key: string,
  target: KeyTarget,
): KeyIntent | undefined {
  const typing = target === "own";
  if (key === "Enter")
    return target === "button" ? undefined : { kind: "next" };
  if (key === "ArrowDown") return { kind: "move", by: 1 };
  if (key === "ArrowUp" || (key === "Escape" && typing))
    return { kind: "move", by: -1 };
  if (typing) return undefined;
  if (key === "ArrowRight") return { kind: "forward" };
  if (key === "ArrowLeft") return { kind: "back" };
  if (key === " " && target === "option") return { kind: "pickFocused" };
  if (/^[1-9]$/.test(key)) return { kind: "pick", index: Number(key) - 1 };
  return undefined;
}

export function keyTarget(element: EventTarget): KeyTarget {
  if (element instanceof HTMLButtonElement) return "button";
  if (!(element instanceof HTMLInputElement)) return "other";
  return element.type === "text" ? "own" : "option";
}

export function refocus(card: HTMLElement, choices: HTMLElement) {
  const active = document.activeElement;
  const free = active === null || active === document.body;
  if (!free && !card.contains(active)) return;
  const inputs = [...choices.querySelectorAll("input")];
  const target =
    inputs.find((input) => input.checked) ??
    inputs.find(
      (input) => input.type === "text" && input.value.trim() !== "",
    ) ??
    inputs[0];
  target?.focus();
}

export function movedTo(
  inputs: readonly HTMLInputElement[],
  at: number,
  by: 1 | -1,
): HTMLInputElement | undefined {
  let from = at;
  if (at === -1 && by < 0) from = inputs.length;
  return inputs[Math.max(0, Math.min(from + by, inputs.length - 1))];
}

export function positionsOf(
  question: Question,
  picked: readonly string[],
): number[] {
  const positions: number[] = [];
  question.options.forEach((option, index) => {
    if (picked.includes(option.label)) positions.push(index);
  });
  return positions;
}
