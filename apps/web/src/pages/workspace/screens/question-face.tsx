import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { Check, List, PanelBottomClose } from "lucide-react";
import {
  ScreenTag,
  SettledAnswers,
  SettledFrame,
} from "@corbits-builder/plugin-ui/screen-card";
import type { PromptAsk } from "@corbits-builder/plugin-ui/composer-bridge";
import type { PromptQuestion } from "@corbits-builder/schemas/conversation";
import { wording } from "../../../config.ts";
import {
  isRecommended,
  keyIntent,
  keyTarget,
  movedTo,
  refocus,
  shownLabel,
  type Asked,
  type FacedQuestion,
  type Question,
} from "./questions-model.ts";
import { Button as SmallButton } from "../../../components/primitives.tsx";
import styles from "./questions-card.module.css";

export type QuestionRule = { readonly id: string; readonly words: ReactNode };

const text = wording.questions;

export function Settled({
  ask,
  answer,
  sent,
}: {
  ask: Asked;
  answer: Extract<PromptQuestion, { status: "answered" }>["answer"];
  sent: boolean;
}) {
  if ("reply" in answer)
    return <SettledReply reply={answer.reply} sent={sent} />;
  return (
    <SettledFrame title={text.answered} untitled ended="answered" focus={sent}>
      <SettledAnswers
        answers={ask.questions.map((question) => {
          const given = answer.answers[question.id];
          return given !== undefined && given.length > 0
            ? {
                asked: question.question,
                answer: given.map(shownLabel).join(", "),
              }
            : {
                asked: question.question,
                answer: text.notAnswered,
                absent: true,
              };
        })}
      />
    </SettledFrame>
  );
}

export function SettledReply({
  reply,
  sent,
}: {
  reply: string;
  sent: boolean;
}) {
  return (
    <SettledFrame
      title={text.answeredInChat}
      untitled
      ended="answered"
      focus={sent}
    >
      <p className={styles.reply}>{reply}</p>
    </SettledFrame>
  );
}

export function ClosedQuestions({ asks }: { asks: readonly string[] }) {
  return (
    <SettledFrame title={text.closed(asks.length)} ended="closed">
      <SettledAnswers
        answers={asks.map((asked) => ({
          asked,
          answer: text.notAnswered,
          absent: true,
        }))}
      />
    </SettledFrame>
  );
}

function OptionText({
  label,
  description,
  recommends,
}: Question["options"][number] & { recommends: boolean }) {
  const words: ReactNode =
    recommends && isRecommended(label) ? (
      <>
        {shownLabel(label)}
        <ScreenTag tone="ok">{text.recommended}</ScreenTag>
      </>
    ) : (
      label
    );
  return (
    <span className={styles.choiceText}>
      <span className={styles.choiceLabel}>{words}</span>
      {description === "" ? null : (
        <span className={styles.choiceDescription}>{description}</span>
      )}
    </span>
  );
}

function QuestionOptionRow({
  option,
  index,
  name,
  multi,
  checked,
  recommends,
  onPick,
}: {
  option: FacedQuestion["options"][number];
  index: number;
  name: string;
  multi: boolean;
  checked: boolean;
  recommends: boolean;
  onPick: (index: number) => void;
}) {
  return (
    <label className={styles.choice} data-checked={checked ? "" : undefined}>
      <span className={styles.mark}>
        <input
          type={multi ? "checkbox" : "radio"}
          name={multi ? undefined : name}
          checked={checked}
          aria-keyshortcuts={String(index + 1)}
          onChange={() => onPick(index)}
          onClick={(event) => {
            event.currentTarget.focus();
            if (!multi && checked) onPick(index);
          }}
        />
        {multi ? <Check aria-hidden="true" /> : null}
      </span>
      <OptionText {...option} recommends={recommends} />
    </label>
  );
}

export function QuestionFace({
  ref,
  name,
  question,
  chosen,
  rule,
  step,
  recommends,
  disabled,
  onPick,
  onHide,
}: {
  ref?: Ref<HTMLDivElement>;
  name: string;
  question: FacedQuestion;
  chosen: readonly number[];
  rule: QuestionRule | undefined;
  step?: ReactNode;
  recommends: boolean;
  disabled?: boolean | undefined;
  onPick: (index: number) => void;
  onHide?: (() => void) | undefined;
}) {
  const multi = question.multiple;
  const lone = question.header === "" && question.options.length === 0;
  const hasControls = step !== undefined || onHide !== undefined;
  const heading = lone
    ? `${styles.boxQuestion} ${styles.lone}`
    : styles.boxQuestion;
  // With no topic to head it, the question itself takes the header's line, beside its controls.
  const questionInHeader = question.header === "";
  const questionHeading = (
    <h3
      className={questionInHeader ? `${heading} ${styles.inHeader}` : heading}
    >
      {question.question}
    </h3>
  );
  return (
    <>
      {(questionInHeader || !lone || hasControls) && (
        <header className={styles.boxHeader}>
          {questionInHeader ? (
            questionHeading
          ) : (
            <p className={styles.topic}>{lone ? null : question.header}</p>
          )}
          {hasControls ? (
            <div className={styles.headerControls}>
              {step}
              {onHide === undefined ? null : (
                <SmallButton
                  size="sm"
                  variant="outline"
                  className={styles.iconOnly}
                  aria-label={text.hide}
                  title={text.hide}
                  disabled={disabled === true}
                  onClick={onHide}
                >
                  <PanelBottomClose aria-hidden="true" />
                </SmallButton>
              )}
            </div>
          ) : null}
        </header>
      )}
      {questionInHeader ? null : questionHeading}
      <div ref={ref} className={styles.thread}>
        <fieldset
          key={name}
          className={styles.question}
          aria-describedby={rule?.id}
        >
          <legend className={styles.prompt}>{question.question}</legend>
          {rule !== undefined && (
            <p id={rule.id} className={styles.rule}>
              {rule.words}
            </p>
          )}
          <div className={styles.choices}>
            {question.options.map((option, index) => (
              <QuestionOptionRow
                key={index}
                option={option}
                index={index}
                name={name}
                multi={multi}
                checked={chosen.includes(index)}
                recommends={recommends}
                onPick={onPick}
              />
            ))}
          </div>
        </fieldset>
      </div>
    </>
  );
}

export function pickRule(
  question: Question,
  picked: number,
  id: string,
): QuestionRule | undefined {
  if (question.options.length === 0) return undefined;
  if (!question.multiple) return { id, words: text.pickOne };
  if (picked === 0) return { id, words: text.pickAny };
  return {
    id,
    words: (
      <>
        {text.pickAny}
        <span className={styles.ruleCount}>
          {text.selected(picked, question.options.length)}
        </span>
      </>
    ),
  };
}

export function ScreenAsk({
  ask,
  onHide,
}: {
  ask: PromptAsk;
  onHide?: (() => void) | undefined;
}) {
  const name = useId();
  const askKey = `${ask.topic}\0${ask.question}`;
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  const collapsed = onHide === undefined && hiddenFor === askKey;
  const question: FacedQuestion = {
    header: ask.topic,
    question: ask.question,
    options: ask.options,
    multiple: false,
  };
  const chosen: number[] = [];
  ask.options.forEach((option, index) => {
    if (option.id === ask.chosen) chosen.push(index);
  });
  const section = useRef<HTMLElement>(null);
  const choices = useRef<HTMLDivElement>(null);
  const pickedHere = useRef(false);
  const pickAt = (index: number) => {
    const option = ask.options[index];
    if (option === undefined) return;
    pickedHere.current = true;
    ask.onPick(option.id);
  };
  useEffect(() => {
    if (
      ask.disabled ||
      !pickedHere.current ||
      section.current === null ||
      choices.current === null
    )
      return;
    refocus(section.current, choices.current);
  }, [ask.disabled]);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (ask.disabled || event.altKey || event.ctrlKey || event.metaKey) return;
    if (keyTarget(event.target) !== "option" || choices.current === null)
      return;
    const intent = keyIntent(event.key, "option");
    if (
      intent === undefined ||
      intent.kind === "next" ||
      intent.kind === "pickFocused"
    )
      return;
    event.preventDefault();
    if (event.repeat && intent.kind !== "move") return;
    if (intent.kind === "move") {
      const inputs = [...choices.current.querySelectorAll("input")];
      const at = inputs.findIndex((input) => input === event.target);
      movedTo(inputs, at, intent.by)?.focus();
      return;
    }
    if (intent.kind === "pick") pickAt(intent.index);
  };
  if (collapsed) {
    return (
      <section
        className={styles.inBox}
        aria-label={ask.topic || ask.question}
        data-place="box"
        data-slot="screen-ask"
        data-collapsed=""
      >
        <header className={styles.boxHeader}>
          <p className={styles.topic}>{ask.topic || ask.question}</p>
          <SmallButton
            size="sm"
            variant="outline"
            disabled={ask.disabled}
            onClick={() => setHiddenFor(null)}
          >
            <List aria-hidden="true" />
            {text.seeAll}
          </SmallButton>
        </header>
      </section>
    );
  }
  const handleHide = onHide ?? (() => setHiddenFor(askKey));
  return (
    <section
      ref={section}
      className={styles.inBox}
      aria-label={ask.question}
      onKeyDown={onKeyDown}
      inert={ask.disabled}
      data-place="box"
      data-slot="screen-ask"
    >
      <QuestionFace
        ref={choices}
        name={name}
        question={question}
        chosen={chosen}
        rule={undefined}
        recommends={false}
        disabled={ask.disabled}
        onPick={pickAt}
        onHide={handleHide}
      />
    </section>
  );
}
