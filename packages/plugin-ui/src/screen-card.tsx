import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import { CheckCircle2, CircleHelp, CirclePause } from "lucide-react";
import { GateBlock } from "@corbits/react-ui";
import form from "./form.module.css";
import styles from "./screen-card.module.css";
import { text } from "./text.ts";

export function ScreenCard({
  title,
  hint,
  actions,
  className,
  children,
}: {
  /** The ask, as the card's heading. */
  title: string;
  /** One quiet line under the title on how to use the card; it holds still while the body scrolls. */
  hint?: string | undefined;
  /** The card's `ScreenActions`; a view whose keys must reach its actions puts them in its body. */
  actions?: ReactNode;
  /** For a view that places something of its own against the card's frame. */
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <GateBlock
      className={
        className === undefined
          ? (styles.card ?? "")
          : `${styles.card ?? ""} ${className}`
      }
      gate={
        hint === undefined
          ? { kind: "form", title }
          : { kind: "form", title, prompt: hint }
      }
      footer={actions}
    >
      <div className={styles.body}>{children}</div>
    </GateBlock>
  );
}

/**
 * A short mark beside a label, such as "Recommended" or "Needs a deployment first": quiet, so it
 * qualifies the label without competing with it. Status takes its soft tint.
 */
export function ScreenTag({
  tone,
  children,
}: {
  tone?: "ok";
  children: ReactNode;
}) {
  return (
    <span className={styles.tag} data-tone={tone} data-slot="screen-tag">
      {children}
    </span>
  );
}

/**
 * What the person must do or decide, at the card's body strength, with its quieter help close
 * under it.
 */
export function ScreenLead({
  help,
  children,
}: {
  help?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={form.lead} data-slot="screen-lead">
      <p>{children}</p>
      {help === undefined ? null : <ScreenHelp>{help}</ScreenHelp>}
    </div>
  );
}

/**
 * A part of a card: a field with its label, help and fault, the buttons that act on it, or a few
 * lines read together. Parts stand apart from each other; what is inside one stays close.
 */
export function ScreenGroup({
  children,
  ...rest
}: {
  children: ReactNode;
  "data-slot"?: string;
}) {
  return (
    <div className={form.group} {...rest}>
      {children}
    </div>
  );
}

/**
 * How-to, caveats and background under what the person must do, quieter than it. A warning they
 * must not miss stays in the card's own body text instead.
 */
export function ScreenHelp({
  id,
  children,
}: {
  /** For the field it helps with to name in aria-describedby. */
  id?: string;
  children: ReactNode;
}) {
  return (
    <p id={id} className={form.hint} data-slot="screen-help">
      {children}
    </p>
  );
}

/** How the frame around some answers ended; answers outside a frame are a person's answer too. */
const SettledEnded = createContext<"answered" | "closed" | "waiting" | null>(
  null,
);

/**
 * A question that takes no more answers, or one this interface cannot draw: a heading that says
 * which, then what was asked and answered. Untitled, what was asked and answered says it alone.
 */
export function SettledFrame({
  title,
  untitled = false,
  ended,
  focus,
  children,
}: {
  /** What the frame is, as its heading and as its name to assistive technology. */
  title: string;
  /** Leaves the heading off the page, where it would only repeat what the frame shows. */
  untitled?: boolean;
  ended: "answered" | "closed" | "waiting";
  /**
   * The person answered from the card this replaces, so focus, which went with the card, comes
   * here rather than to the page's start.
   */
  focus?: boolean;
  children: ReactNode;
}) {
  const frame = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focus === true && document.activeElement === document.body)
      frame.current?.focus();
  }, [focus]);
  return (
    <section
      ref={frame}
      tabIndex={-1}
      className={styles.settled}
      aria-label={title}
      data-slot="question-settled"
      data-ended={ended}
    >
      {untitled ? null : (
        <p className={styles.settledTitle}>
          {ended === "closed" ? (
            <CirclePause className={styles.settledMark} aria-hidden />
          ) : null}
          {ended === "waiting" ? (
            <CircleHelp className={styles.settledMark} aria-hidden />
          ) : null}
          {title}
        </p>
      )}
      <div className={styles.settledBody}>
        <SettledEnded.Provider value={ended}>{children}</SettledEnded.Provider>
      </div>
    </section>
  );
}

/**
 * Each thing asked with its answer; an answer that is an absence is muted so it never reads as one.
 * Answered, they open with a quiet line that says so, and how many choices it took.
 */
export function SettledAnswers({
  answers,
}: {
  answers: readonly { asked: string; answer: string; absent?: boolean }[];
}) {
  const ended = useContext(SettledEnded);
  return (
    <>
      {ended === null || ended === "answered" ? (
        <p className={styles.answersHeader}>
          <CheckCircle2 className={styles.answersMark} aria-hidden />
          {text.settled.answered(answers.length)}
        </p>
      ) : null}
      <dl className={styles.answers}>
        {answers.map(({ asked, answer, absent }, index) => (
          <div key={index}>
            <dt>{asked}</dt>
            <dd data-absent={absent === true ? "" : undefined}>{answer}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/** An answered screen, inside the frame its host draws: what was asked, then what was chosen. */
export function ScreenSettled({
  asked,
  answer,
}: {
  asked: string;
  answer: string;
}) {
  return <SettledAnswers answers={[{ asked, answer }]} />;
}

/** An answered screen whose outcome reads as one sentence, where there was no question to repeat. */
export function ScreenSettledLine({ children }: { children: string }) {
  return <p className={styles.settledLine}>{children}</p>;
}
