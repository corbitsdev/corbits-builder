import { useQuestionOutcome } from "./question-outcome.tsx";
import { useMemo, useState } from "react";
import type {
  GivenQuestionAnswer,
  PromptQuestion,
} from "@corbits-builder/schemas/conversation";
import {
  answerLabels,
  enterAnswer,
  isRecommended,
  keyIntent,
  pick,
  progressFor,
  sentAnswer,
  shownLabel,
  startingProgress,
  useAnswer,
  withWords,
  type KeyIntent,
  type KeyTarget,
  type Progress,
} from "./questions-model.ts";
import {
  ClosedQuestions,
  ScreenAsk,
  Settled,
  SettledReply,
} from "./question-face.tsx";
import { OpenCard } from "./open-card.tsx";

export {
  ClosedQuestions,
  ScreenAsk,
  SettledReply,
  answerLabels,
  enterAnswer,
  isRecommended,
  keyIntent,
  pick,
  sentAnswer,
  shownLabel,
  useAnswer,
  withWords,
  type KeyIntent,
  type KeyTarget,
};

export function QuestionsCard({
  question,
  disabled,
  onAnswer,
  onSetAside,
}: {
  question: PromptQuestion;
  disabled: boolean;
  onAnswer: (answer: GivenQuestionAnswer) => Promise<boolean>;
  onSetAside?: (() => void) | undefined;
}) {
  const { questionId, asked } = question;
  const outcome = useQuestionOutcome(questionId);
  const readProgress = useMemo(
    () => progressFor(asked.questions),
    [asked.questions],
  );
  const { draft, change, sending, send } = useAnswer(
    `unsent:questions:${questionId}`,
    readProgress,
    onAnswer,
  );
  const progress = draft ?? startingProgress(asked.questions);
  const update = (next: (current: Progress) => Progress) =>
    change((current) => next(current ?? startingProgress(asked.questions)));
  const [focusFollows, setFocusFollows] = useState(false);
  switch (question.status) {
    case "open":
      return (
        <OpenCard
          id={questionId}
          ask={asked}
          blocked={disabled}
          sending={sending || outcome?.kind === "sending"}
          fault={
            outcome !== undefined && "fault" in outcome
              ? outcome.fault
              : undefined
          }
          onSend={(answer) => void send(answer)}
          step={progress.step}
          answers={progress.answers}
          onStep={(to) =>
            update((current) => ({ step: to, answers: current.answers }))
          }
          onAnswer={(at, answer) =>
            update((current) => ({
              step: current.step,
              answers: current.answers.map((item, index) =>
                index === at ? answer : item,
              ),
            }))
          }
          focusFollows={focusFollows}
          onFocusFollows={() => setFocusFollows(true)}
          onSetAside={onSetAside}
        />
      );
    case "answered":
      return (
        <Settled ask={asked} answer={question.answer} sent={focusFollows} />
      );
    case "withdrawn":
      return (
        <ClosedQuestions
          asks={asked.questions.map(({ question: ask }) => ask)}
        />
      );
    default:
      return question satisfies never;
  }
}
