/**
 * One step of a way to a design of the person's own, over the whole page, with its question, chip
 * and Send in the prompt box. The step and every pick live in the screen's draft, so the host's
 * kept draft brings a reload back to the same step as the person left it.
 */
import type { ComponentType } from "react";
import { Button } from "@corbits/react-ui";
import {
  usePromptAsk,
  usePromptPlaceholder,
  usePromptSend,
  usePromptToken,
  type PromptAsk,
  type PromptToken,
} from "@corbits-builder/plugin-ui/screen-actions";
import { startingValue } from "../aesthetic/schema.ts";
import { Scorecard } from "../aesthetic/scorecard.tsx";
import { AestheticStep } from "../aesthetic/step.tsx";
import { AXES } from "../aesthetic/traits.ts";
import type { FrameProps } from "../review/view.tsx";
import { text } from "./definition.ts";
import { backFrom, NO_OVERRIDES, sendOn, type Draft } from "./guided.ts";
import { ColorStep, TypographyStep } from "./look-steps.tsx";
import type { Output, Step } from "./schema.ts";
import { stepBoxOf } from "./step-box.ts";
import styles from "./steps.module.css";

type Props = {
  step: Step;
  draft: Draft;
  setDraft(change: Draft): void;
  submit(answer: typeof Output.infer): Promise<boolean>;
  submitting: boolean;
  sample: string;
  Frame: ComponentType<FrameProps>;
};

// A step's question has no options to pick; the box only asks it.
const ignore = () => undefined;

export function DesignStep(props: Props) {
  const { step, draft, setDraft, submit, submitting } = props;
  const box = stepBoxOf(step, draft);
  let ask: PromptAsk | undefined;
  if (box.question !== undefined)
    ask = {
      topic: "",
      question: box.question,
      options: [],
      chosen: undefined,
      disabled: submitting,
      onPick: ignore,
    };
  usePromptAsk(ask);
  let chip: PromptToken | undefined;
  if (box.chip !== undefined)
    chip = {
      label: box.chip,
      disabled: submitting,
      onRemove: () => setDraft(box.clear),
    };
  usePromptToken(chip);
  usePromptPlaceholder(box.placeholder);
  usePromptSend((words) => {
    const sent = sendOn(draft, words);
    if (sent === undefined) return false;
    if ("answer" in sent) return submit(sent.answer);
    setDraft(sent.draft);
    return true;
  }, box.label);

  return (
    <div className={styles.step} data-step={step}>
      <div className={styles.back}>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => setDraft(backFrom(draft))}
        >
          {text.back}
        </Button>
      </div>
      <StepBody {...props} />
    </div>
  );
}

function Heading({
  words,
}: {
  words: { eyebrow: string; title: string; intro: string };
}) {
  return (
    <header className={styles.header}>
      <p className={styles.eyebrow}>{words.eyebrow}</p>
      <h2 className={styles.title}>{words.title}</h2>
      <p className={styles.intro}>{words.intro}</p>
    </header>
  );
}

function StepBody({ step, draft, setDraft, submitting, sample, Frame }: Props) {
  const look = { draft, setDraft, disabled: submitting, sample, Frame };
  if (step === "color")
    return (
      <>
        <Heading words={text.steps.color} />
        <ColorStep {...look} />
      </>
    );
  if (step === "typography")
    return (
      <>
        <Heading words={text.steps.typography} />
        <TypographyStep {...look} />
      </>
    );
  // The sliders start at their suggested stops, which the guided draft holds from its start.
  const sliders = draft.sliders ?? { values: startingValue(AXES) };
  if (step === "scorecard")
    return (
      <Scorecard
        sliders={sliders.values}
        value={draft.overrides ?? NO_OVERRIDES}
        onChange={(overrides) => setDraft({ overrides })}
        disabled={submitting}
      />
    );
  const words = text.steps.sliders;
  return (
    <>
      <Heading words={words} />
      <AestheticStep
        title={words.feel}
        suggestion={words.suggestion}
        axes={AXES}
        value={sliders.values}
        onChange={(values) => setDraft({ sliders: { ...sliders, values } })}
        disabled={submitting}
      />
    </>
  );
}
