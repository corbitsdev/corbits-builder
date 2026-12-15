import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import { ChevronLeft } from "lucide-react";
import { Button } from "@corbits/react-ui";
import { Tooltip } from "@corbits/react-ui/ui/tooltip";
import { useComposerBridge } from "@corbits-builder/plugin-ui/composer-bridge";
import type { GivenQuestionAnswer } from "@corbits-builder/schemas/conversation";
import { wording } from "../../../config.ts";
import { Fault, KeyHint } from "../../../components/primitives.tsx";
import {
  answered,
  boxPlaceholder,
  chosenOf,
  enterAnswer,
  keyIntent,
  keyTarget,
  movedTo,
  pick,
  positionsOf,
  refocus,
  sentAnswer,
  withWords,
  type Answer,
  type Asked,
  type KeyIntent,
  type Question,
} from "./questions-model.ts";
import { QuestionFace, pickRule } from "./question-face.tsx";
import styles from "./questions-card.module.css";

const text = wording.questions;

function StepProgress({
  questions,
  step,
  onBack,
}: {
  questions: readonly Question[];
  step: number;
  onBack: () => void;
}) {
  if (questions.length <= 1) return null;
  return (
    <div className={styles.step}>
      {step === 0 ? null : (
        <Tooltip label={<KeyHint {...text.backKeys} />}>
          <button
            type="button"
            className={styles.stepBack}
            aria-label={text.back}
            aria-keyshortcuts="ArrowLeft"
            onClick={onBack}
          >
            <ChevronLeft aria-hidden />
          </button>
        </Tooltip>
      )}
      <ol className={styles.progress} aria-hidden="true">
        {questions.map((item, index) => (
          <li
            key={item.id}
            data-state={
              index < step ? "done" : index === step ? "open" : "ahead"
            }
          />
        ))}
      </ol>
      <p className={styles.said} aria-live="polite">
        {text.position(step + 1, questions.length)}
      </p>
    </div>
  );
}

function dispatchOpenCardIntent(params: {
  intent: KeyIntent;
  event: KeyboardEvent<HTMLElement>;
  inputs: readonly HTMLInputElement[];
  at: number;
  question: Question;
  answer: Answer;
  aimed: RefObject<HTMLInputElement | null>;
  step: number;
  ready: boolean;
  last: boolean;
  next: (current: Answer) => void;
  go: (to: number) => void;
  choose: (index: number) => void;
}) {
  const {
    intent,
    event,
    inputs,
    at,
    question,
    answer,
    aimed,
    step,
    ready,
    last,
    next,
    go,
    choose,
  } = params;
  switch (intent.kind) {
    case "next":
      return next(
        event.target === aimed.current
          ? enterAnswer(question, answer, at)
          : answer,
      );
    case "forward":
      if (ready && !last) go(step + 1);
      return;
    case "back":
      if (step > 0) go(step - 1);
      return;
    case "pick":
      return choose(intent.index);
    case "pickFocused":
      return choose(at);
    case "move": {
      const target = movedTo(inputs, at, intent.by);
      if (target === undefined) return;
      aimed.current = target;
      target.focus();
    }
  }
}

export type OpenCardProps = {
  id: string;
  ask: Asked;
  blocked: boolean;
  sending: boolean;
  fault: string | undefined;
  onSend: (answer: GivenQuestionAnswer) => void;
  step: number;
  answers: readonly Answer[];
  onStep: (to: number) => void;
  onAnswer: (at: number, answer: Answer) => void;
  focusFollows: boolean;
  onFocusFollows: () => void;
  onSetAside?: (() => void) | undefined;
};

function useOpenCardState(
  props: OpenCardProps,
  card: RefObject<HTMLElement | null>,
  choices: RefObject<HTMLDivElement | null>,
) {
  const {
    ask,
    blocked,
    sending,
    onSend,
    step,
    answers,
    onStep,
    onAnswer,
    focusFollows,
    onFocusFollows,
  } = props;
  const { questions } = ask;
  const question = questions[step];
  const answerOf = (index: number): Answer =>
    answers[index] ?? { chosen: [], own: "" };
  const answer = answerOf(step);
  const last = step === questions.length - 1;
  const ready = answered(answer);
  const disabled = blocked || sending;
  const go = (to: number) => {
    onStep(Math.max(0, Math.min(to, questions.length - 1)));
    onFocusFollows();
  };
  const next = (current: Answer) => {
    if (disabled || !answered(current)) return;
    if (current !== answer) onAnswer(step, current);
    if (!last) return go(step + 1);
    onFocusFollows();
    onSend(
      sentAnswer(
        questions.map((item, index) => ({
          question: item,
          answer: index === step ? current : answerOf(index),
        })),
      ),
    );
  };
  const picked = question === undefined ? [] : chosenOf(question, answer);
  const started = answers.some(answered);
  useComposerBridge({
    placeholder:
      question === undefined
        ? undefined
        : boxPlaceholder(question, picked, started),
    send:
      question !== undefined && !disabled
        ? (words) => {
            const current =
              words === ""
                ? answer
                : withWords(question, answer, words, started);
            if (current === undefined) return false;
            next(current);
            return true;
          }
        : undefined,
  });
  useEffect(() => {
    if (
      !focusFollows ||
      disabled ||
      card.current === null ||
      choices.current === null
    )
      return;
    refocus(card.current, choices.current);
  }, [step, focusFollows, disabled, card, choices]);
  return { question, answer, last, ready, disabled, go, next, picked };
}

function OpenCardNextButton({
  ready,
  disabled,
  last,
  sending,
  onNext,
}: {
  ready: boolean;
  disabled: boolean;
  last: boolean;
  sending: boolean;
  onNext: () => void;
}) {
  if (!ready) return null;
  return (
    <div className={styles.hosted} inert={disabled}>
      <Tooltip label={<KeyHint {...(last ? text.sendKeys : text.nextKeys)} />}>
        <Button
          type="button"
          size="sm"
          aria-keyshortcuts={last ? "Enter" : "Enter ArrowRight"}
          onClick={onNext}
        >
          {sending ? text.sending : last ? text.send : text.next}
        </Button>
      </Tooltip>
    </div>
  );
}

export function OpenCard(props: OpenCardProps) {
  const { id, ask, sending, fault, step, onAnswer, onSetAside } = props;
  const slot = useComposerBridge()?.renderActions ?? null;
  const card = useRef<HTMLElement>(null);
  const choices = useRef<HTMLDivElement>(null);
  const aimed = useRef<HTMLInputElement>(null);
  const st = useOpenCardState(props, card, choices);
  if (st.question === undefined) return null;
  const question = st.question;
  const choose = (index: number) => {
    if (question.options[index] !== undefined)
      onAnswer(step, pick(question, st.answer, index));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (st.disabled || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const intent = keyIntent(event.key, keyTarget(event.target));
    if (intent === undefined) return;
    event.preventDefault();
    if ((event.repeat && intent.kind !== "move") || choices.current === null)
      return;
    const inputs = [...choices.current.querySelectorAll("input")];
    const at = inputs.findIndex((input) => input === event.target);
    dispatchOpenCardIntent({
      intent,
      event,
      inputs,
      at,
      question,
      answer: st.answer,
      aimed,
      step,
      ready: st.ready,
      last: st.last,
      next: st.next,
      go: st.go,
      choose,
    });
  };
  const headerControls =
    ask.questions.length <= 1 && onSetAside === undefined ? undefined : (
      <div className={styles.headerControls}>
        <StepProgress
          questions={ask.questions}
          step={step}
          onBack={() => st.go(step - 1)}
        />
        {onSetAside === undefined ? null : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={st.disabled}
            onClick={onSetAside}
            data-slot="skip-question"
          >
            {wording.questions.hide}
          </Button>
        )}
      </div>
    );
  const nextSlot = slot?.(
    <OpenCardNextButton
      ready={st.ready}
      disabled={st.disabled}
      last={st.last}
      sending={sending}
      onNext={() => st.next(st.answer)}
    />,
  );
  return (
    <section
      ref={card}
      className={styles.inBox}
      aria-label={question.question}
      onKeyDown={onKeyDown}
      inert={st.disabled}
      data-place="box"
    >
      <QuestionFace
        ref={choices}
        name={`${id}-${question.id}`}
        question={question}
        chosen={positionsOf(question, st.picked)}
        rule={pickRule(question, st.picked.length, `${id}-${question.id}-rule`)}
        recommends
        step={headerControls}
        onPick={choose}
      />
      {fault !== undefined ? (
        <div className={styles.fault}>
          <Fault>{fault}</Fault>
        </div>
      ) : null}
      {nextSlot}
    </section>
  );
}
