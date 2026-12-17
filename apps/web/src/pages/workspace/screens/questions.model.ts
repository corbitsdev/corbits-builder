import { useRef, useState } from "react";
import { type } from "arktype";
import {
  answeredWith,
  type ConversationQuestion,
  type GivenQuestionAnswer,
  deliveredAnswer,
} from "@corbits-builder/schemas/conversation";
import { wording } from "../../../config.ts";
import { ProductApiError, refusalBody } from "../../../api/transport.ts";
import type { AnswerOutcome } from "./question-outcome.tsx";
import type { AnswerOptions } from "./questions-model.ts";
import { answerQuestion } from "../../../api/conversation.ts";

const CodedRefusal = type({ code: "string" });

async function failedAnswerOutcome(
  cause: unknown,
  accepted: boolean,
  answer: GivenQuestionAnswer,
): Promise<AnswerOutcome> {
  const status =
    cause instanceof ProductApiError ? cause.response.status : undefined;
  const body =
    cause instanceof ProductApiError ? await refusalBody(cause) : undefined;
  const code = CodedRefusal.allows(body) ? body.code : undefined;
  const kind = answerFailure(status, code, accepted);
  const fault = wording.questions.answerFault[kind];
  return kind === "accepted"
    ? { kind, answer: deliveredAnswer(answer), fault }
    : { kind, fault };
}

export function useQuestions({
  projectId,
  loaded,
  archived,
  reload,
  onChanged,
  setSending,
  uploadFiles,
  clearFiles,
}: {
  projectId: string;
  /** The questions in the room's latest conversation read. */
  loaded: readonly ConversationQuestion[];
  archived: boolean;
  reload: () => void;
  onChanged: () => void;
  setSending: (sending: boolean) => void;
  /** Uploads the files attached in the prompt box; their artifact ids, or undefined when it failed. */
  uploadFiles: () => Promise<readonly string[] | undefined>;
  clearFiles: () => void;
}): {
  outcomes: ReadonlyMap<string, AnswerOutcome>;
  questions: ConversationQuestion[];
  openQuestion: ConversationQuestion | undefined;
  /** Sends an answer with the files attached in the box, which a cancel leaves there. */
  answer: (
    questionId: string,
    answer: GivenQuestionAnswer,
    options?: AnswerOptions,
  ) => Promise<boolean>;
} {
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, AnswerOutcome>>(
    () => new Map(),
  );
  const inFlight = useRef(new Set<string>());
  const record = (questionId: string, outcome: AnswerOutcome) =>
    setOutcomes((current) => {
      const next = new Map(current);
      next.delete(questionId);
      next.set(questionId, outcome);
      return next;
    });
  // An answer the server accepted shows as answered while the query refetches, so its card
  // settles at once and later typing goes to the conversation rather than to an answered question.
  const questions = (archived ? [] : loaded).map(
    (question): ConversationQuestion => {
      const outcome = outcomes.get(question.questionId);
      if (question.status !== "open" || outcome?.kind !== "accepted")
        return question;
      return answeredWith(question, outcome.answer);
    },
  );
  const deliverAnswer = async (
    questionId: string,
    given: GivenQuestionAnswer,
    options?: AnswerOptions,
  ): Promise<boolean> => {
    if (inFlight.current.has(questionId)) return false;
    inFlight.current.add(questionId);
    record(questionId, { kind: "sending" });
    setSending(true);
    let accepted = false;
    let answer = given;
    try {
      const attachments = options?.cancel === true ? [] : await uploadFiles();
      if (attachments === undefined) {
        const fault = wording.questions.answerFault.unsent;
        record(questionId, { kind: "unsent", fault });
        return false;
      }
      if (attachments.length > 0)
        answer = { ...given, attachments: [...attachments] };
      await answerQuestion(projectId, questionId, answer);
      accepted = true;
      if (attachments.length > 0) clearFiles();
      record(questionId, {
        kind: "accepted",
        answer: deliveredAnswer(answer),
      });
      reload();
      onChanged();
      return true;
    } catch (cause) {
      record(questionId, await failedAnswerOutcome(cause, accepted, answer));
      return accepted;
    } finally {
      inFlight.current.delete(questionId);
      setSending(inFlight.current.size > 0);
    }
  };
  return {
    outcomes,
    questions,
    openQuestion: questions.find(({ status }) => status === "open"),
    answer: deliverAnswer,
  };
}

/** Only an explicit refusal or unavailable route proves that delivery did not happen. */
export function answerFailure(
  status: number | undefined,
  code: string | undefined,
  accepted: boolean,
): "refused" | "unsent" | "unknown" | "accepted" {
  if (accepted) return "accepted";
  if (
    status === 503 &&
    (code === "question_answer_unavailable" ||
      code === "conversation_unreadable")
  )
    return "unsent";
  if (status !== undefined && status >= 400 && status < 500 && status !== 408)
    return "refused";
  return "unknown";
}
