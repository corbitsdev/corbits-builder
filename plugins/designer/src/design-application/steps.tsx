import type { ComponentType } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@corbits/react-ui";
import {
  usePromptAsk,
  usePromptPlaceholder,
  usePromptSend,
  usePromptToken,
  type PromptAsk,
  type PromptToken,
} from "@corbits-builder/plugin-ui/screen-actions";
import type { InspirationCard } from "../aesthetic/schema.ts";
import { Scorecard } from "../aesthetic/scorecard.tsx";
import { AestheticStep } from "../aesthetic/step.tsx";
import { AXES } from "../aesthetic/traits.ts";
import type { FrameProps } from "../review/view.tsx";
import { text } from "./definition.ts";
import {
  backFrom,
  overridesOf,
  sendOn,
  slidersOf,
  withInspirationImages,
  withoutInspirationImages,
  type Draft,
  type Sent,
} from "./guided.ts";
import { ColorStep, TypographyStep } from "./look-steps.tsx";
import type { Output, Step } from "./schema.ts";
import { stepBoxOf } from "./step-box.ts";
import styles from "./steps.module.css";
import viewStyles from "./view.module.css";

export type Part = {
  inspiration?: readonly InspirationCard[] | undefined;
  draft: Draft;
  setDraft(change: Draft): void;
  submit(answer: typeof Output.infer): Promise<boolean>;
  submitting: boolean;
  Frame: ComponentType<FrameProps>;
};
type Props = Part & { step: Step };

// A step's question has no options to pick, so the box only asks it.
const ignore = () => undefined;

export function sendTo({ submit, setDraft }: Part, sent: Sent | undefined) {
  if (sent === undefined) return false;
  if ("answer" in sent) return submit(sent.answer);
  setDraft(sent.draft);
  return true;
}

export function DesignStep(props: Props) {
  const { step, draft, setDraft, submitting } = props;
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
  const chips: PromptToken[] = [];
  if (box.chip !== undefined)
    chips.push({
      label: box.chip,
      disabled: submitting,
      onRemove: () => setDraft(box.clear),
    });
  usePromptToken(chips);
  usePromptPlaceholder(box.placeholder);
  usePromptSend((words) => {
    let active = draft;
    let seeded: Draft | undefined;
    if (step === "scorecard" && draft.overrides === undefined) {
      const overrides = overridesOf(props.inspiration);
      active = { ...draft, overrides };
      seeded = { overrides };
    }
    const sent = sendOn(active, words);
    if (sent !== undefined && "draft" in sent && seeded !== undefined)
      return sendTo(props, { draft: { ...seeded, ...sent.draft } });
    return sendTo(props, sent);
  }, box.label);

  return (
    <div className={styles.step} data-step={step}>
      <div className={styles.back}>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className={styles.backButton}
          onClick={() => setDraft(backFrom(draft))}
        >
          <ArrowLeft size={16} aria-hidden="true" />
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
      <h2 className={viewStyles.heading}>{words.title}</h2>
      <p className={styles.intro}>{words.intro}</p>
    </header>
  );
}

function StepBody({
  inspiration,
  step,
  draft,
  setDraft,
  submitting,
  Frame,
}: Props) {
  const look = { draft, setDraft, disabled: submitting, Frame };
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
  const sliders = slidersOf(draft);
  if (step === "scorecard")
    return (
      <Scorecard
        sliders={sliders.values}
        value={withInspirationImages(
          draft.overrides ?? overridesOf(inspiration),
          inspiration,
        )}
        onChange={(overrides) =>
          setDraft({ overrides: withoutInspirationImages(overrides) })
        }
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
