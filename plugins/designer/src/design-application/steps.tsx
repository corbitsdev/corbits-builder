import { Button } from "@corbits/react-ui";
import { ArrowLeft } from "lucide-react";
import {
  commented,
  type CommentEvent,
} from "@corbits-builder/plugin-ui/comments";
import {
  useComposerBridge,
  type PromptAsk,
  type PromptComments,
  type PromptToken,
} from "@corbits-builder/plugin-ui/composer-bridge";
import type { InspirationCard } from "../aesthetic/schema.ts";
import { Scorecard } from "../aesthetic/scorecard.tsx";
import { AestheticStep } from "../aesthetic/step.tsx";
import { commentsOnCards, SLIDERS } from "../aesthetic/traits.ts";
import { text } from "./definition.ts";
import {
  backFrom,
  NO_OVERRIDES,
  openingOn,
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
  setDraft: (change: Draft) => void;
  submit: (answer: typeof Output.infer) => Promise<boolean>;
  submitting: boolean;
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

/** The scorecard's saved comments, for the prompt box's comments chip. */
export function scorecardComments({
  step,
  draft,
  setDraft,
  submitting,
  inspiration,
}: Props): PromptComments | undefined {
  if (step !== "scorecard") return undefined;
  const overrides = draft.overrides ?? overridesOf(inspiration);
  const { comments } = overrides;
  const first = comments.comments[0];
  if (first === undefined) return undefined;
  // The layer hands back read-only lists; the saved value is plain arrays.
  const change = (event: CommentEvent) => {
    const next = commented(comments, event);
    setDraft({
      overrides: {
        ...overrides,
        comments: { comments: [...next.comments], writing: next.writing },
      },
    });
  };
  const { writing } = comments;
  return {
    count: comments.comments.length,
    disabled: submitting,
    // Opening the first comment's box scrolls it into view and focuses its field. A second open on
    // the same pin would close it, so a box already open there stays as it is.
    onShow: () => {
      if (submitting) return;
      if (writing?.kind === "open" && writing.id === first.id) return;
      change({ kind: "open", id: first.id });
    },
    onRemove: () => change({ kind: "clear" }),
  };
}

export function DesignStep(props: Props) {
  const { step, draft, setDraft, submitting } = props;
  let active = draft;
  if (step === "scorecard" && draft.overrides === undefined)
    active = { ...draft, overrides: overridesOf(props.inspiration) };
  const box = stepBoxOf(step, active);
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
  const chips: PromptToken[] = [];
  if (box.chip !== undefined)
    chips.push({
      label: box.chip,
      disabled: submitting,
      onRemove: () => setDraft(box.clear),
    });
  const bridge = useComposerBridge({
    ask,
    tokens: chips,
    comments: scorecardComments(props),
    placeholder: box.placeholder,
    send: (words) => sendTo(props, sendOn(active, words)),
    sendLabel: box.label,
  });
  const renderForward = bridge?.renderPrimaryAction ?? bridge?.renderActions;
  const { writing } = commentsOnCards(active.overrides ?? NO_OVERRIDES);

  return (
    <div className={styles.step} data-step={step}>
      {step === "scorecard" &&
        renderForward?.(
          <Button
            type="button"
            disabled={submitting || box.chip !== undefined || writing !== null}
            onClick={() =>
              setDraft({ ...active, ...openingOn(active, "color") })
            }
          >
            {text.steps.scorecard.forward}
          </Button>,
        )}
      <StepBody {...props} />
    </div>
  );
}

/**
 * The way back from a step, set over the page rather than in what scrolls, so it stays in the
 * corner as the close button does.
 */
export function StepBack({
  draft,
  setDraft,
}: Pick<Props, "draft" | "setDraft">) {
  return (
    <Button
      type="button"
      size="icon"
      variant="outline"
      className={styles.back}
      aria-label={text.back}
      title={text.back}
      onClick={() => setDraft(backFrom(draft))}
    >
      <ArrowLeft size={16} aria-hidden="true" />
    </Button>
  );
}

function Heading({
  words,
}: {
  words: { eyebrow: string; title: string; intro?: string };
}) {
  return (
    <header className={styles.header}>
      <p className={styles.eyebrow}>{words.eyebrow}</p>
      <h2 className={viewStyles.heading}>{words.title}</h2>
      {words.intro === undefined ? null : (
        <p className={styles.intro}>{words.intro}</p>
      )}
    </header>
  );
}

function StepBody({ inspiration, step, draft, setDraft, submitting }: Props) {
  const look = { draft, setDraft, disabled: submitting };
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
      <>
        <Heading
          words={{
            eyebrow: text.steps.scorecard.eyebrow,
            title: text.scorecardTitle,
          }}
        />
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
      </>
    );
  const words = text.steps.sliders;
  return (
    <>
      <Heading words={words} />
      <AestheticStep
        title={words.feel}
        suggestion={words.suggestion}
        axes={SLIDERS}
        value={sliders.values}
        onChange={(values) => setDraft({ sliders: { ...sliders, values } })}
        disabled={submitting}
      />
    </>
  );
}
