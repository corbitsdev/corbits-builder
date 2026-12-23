import { Button } from "@corbits/react-ui";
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
import { PageBack } from "@corbits-builder/plugin-ui/page";
import { Scorecard } from "../../aesthetic/scorecard.tsx";
import { AestheticStep } from "../../aesthetic/step.tsx";
import { commentsOnCards, SLIDERS } from "../../aesthetic/traits.ts";
import { text } from "../text.ts";
import {
  backFrom,
  NO_OVERRIDES,
  openingOn,
  overridesOf,
  sendOn,
  slidersOf,
  unsentComments,
  withoutInspirationImages,
  type Part,
  sendTo,
} from "../draft.ts";
import { ColorStep, TypographyStep } from "./look-steps.tsx";
import type { Step } from "../schema.ts";
import { stepBoxOf } from "./prompt.ts";
import { StepHeading } from "../../step-heading.tsx";
import styles from "./steps.module.css";
import type {
  DesignOverrides,
  InspirationCard,
} from "../../aesthetic/schema.ts";

type Props = Part & { step: Step };

// A step's question has no options to pick, so the box only asks it.
const ignore = () => undefined;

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
  if (step === "sliders" && draft.sliders === undefined)
    active = { ...draft, sliders: slidersOf(draft) };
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
    send: (words, attached) => sendTo(props, sendOn(active, words, attached)),
    sendLabel: box.label,
  });
  const renderForward = bridge?.renderPrimaryAction ?? bridge?.renderActions;
  const { writing } = commentsOnCards(active.overrides ?? NO_OVERRIDES);

  return (
    <div className={styles.step} data-step={step}>
      {step === "sliders" &&
        renderForward?.(
          <Button
            type="button"
            disabled={submitting}
            onClick={() =>
              setDraft({ ...active, ...openingOn(active, "scorecard") })
            }
          >
            {text.steps.sliders.forward}
          </Button>,
        )}
      {step === "scorecard" &&
        renderForward?.(
          <Button
            type="button"
            disabled={
              submitting ||
              unsentComments(active).length > 0 ||
              writing !== null
            }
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

/** The way back from a step, for the page's top row. */
export function DesignStepBack({
  draft,
  setDraft,
}: Pick<Props, "draft" | "setDraft">) {
  return (
    <PageBack label={text.back} onClick={() => setDraft(backFrom(draft))} />
  );
}

function StepBody({ inspiration, step, draft, setDraft, submitting }: Props) {
  const look = { draft, setDraft, disabled: submitting };
  if (step === "color")
    return (
      <>
        <StepHeading
          eyebrow={text.steps.color.eyebrow}
          title={text.steps.color.title}
          intro={text.steps.color.intro}
        />
        <ColorStep {...look} />
      </>
    );
  if (step === "typography")
    return (
      <>
        <StepHeading
          eyebrow={text.steps.typography.eyebrow}
          title={text.steps.typography.title}
          intro={text.steps.typography.intro}
        />
        <TypographyStep {...look} />
      </>
    );
  const sliders = slidersOf(draft);
  if (step === "scorecard")
    return (
      <>
        <StepHeading
          eyebrow={text.steps.scorecard.eyebrow}
          title={text.scorecardTitle}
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
      <StepHeading
        eyebrow={words.eyebrow}
        title={words.title}
        intro={words.intro}
      />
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

function withInspirationImages(
  overrides: DesignOverrides,
  resolved?: readonly InspirationCard[],
): DesignOverrides {
  if (resolved === undefined || overrides.inspiration.length === 0)
    return overrides;
  const byId = new Map<string, readonly string[]>();
  for (const card of resolved) {
    if (card.source === "inspiration" && card.images !== undefined)
      byId.set(card.id, card.images);
  }
  if (byId.size === 0) return overrides;
  let changed = false;
  const inspiration = overrides.inspiration.map((card) => {
    if (card.source !== "inspiration" || card.images !== undefined) return card;
    const images = byId.get(card.id);
    if (images === undefined) return card;
    changed = true;
    return { ...card, images: [...images] };
  });
  if (!changed) return overrides;
  return { ...overrides, inspiration };
}
