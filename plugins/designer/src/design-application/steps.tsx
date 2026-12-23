import { Button } from "@corbits/react-ui";
import {
  commented,
  type CommentEvent,
} from "@corbits-builder/plugin-ui/comments";
import {
  useComposerBridge,
  type PromptComments,
  type PromptToken,
} from "@corbits-builder/plugin-ui/composer-bridge";
import { PageBack } from "@corbits-builder/plugin-ui/page";
import type { InspirationCard } from "../aesthetic/schema.ts";
import { Scorecard } from "../aesthetic/scorecard.tsx";
import { commentsOnCards, scorecard } from "../aesthetic/traits.ts";
import { fontNames, fontsOn } from "./card-values.ts";
import { text } from "./definition.ts";
import {
  backFrom,
  guidedChoicesOf,
  NO_OVERRIDES,
  openingOn,
  overridesOf,
  sendOn,
  slidersOf,
  unsentComments,
  withInspirationImages,
  withoutInspirationImages,
  type Draft,
  type Sent,
} from "./guided.ts";
import { ColorStep, TypographyStep } from "./look-steps.tsx";
import { scorecardLook } from "./looks.ts";
import type { Output, Step } from "./schema.ts";
import { SliderTray } from "./slider-tray.tsx";
import { stepBoxOf } from "./step-box.ts";
import { StepHeading } from "../step-heading.tsx";
import styles from "./steps.module.css";

export type Part = {
  inspiration?: readonly InspirationCard[] | undefined;
  draft: Draft;
  setDraft: (change: Draft) => void;
  submit: (answer: typeof Output.infer) => Promise<boolean>;
  submitting: boolean;
};
type Props = Part & { step: Step };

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
  if (step === "scorecard")
    active = { ...draft, ...openingOn(draft, step, props.inspiration) };
  const box = stepBoxOf(step, active);
  const chips: PromptToken[] = [];
  if (box.chip !== undefined)
    chips.push({
      label: box.chip,
      disabled: submitting,
      onRemove: () => setDraft(box.clear),
    });
  const bridge = useComposerBridge({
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
      <StepBody {...props} draft={active} />
    </div>
  );
}

/** What picking a pairing still changes, when a comment on the scorecard set a font. */
function typographyIntro(draft: Draft): string {
  const { cards } = guidedChoicesOf(draft);
  const { title, body } = fontsOn(cards);
  const { intro, fontsSet, titleSet, bodySet } = text.steps.typography;
  if (title !== undefined && body !== undefined)
    return fontsSet(fontNames("", cards));
  if (title !== undefined) return titleSet(title);
  if (body !== undefined) return bodySet(body);
  return intro;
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
          intro={typographyIntro(draft)}
        />
        <TypographyStep {...look} />
      </>
    );
  const sliders = slidersOf(draft);
  const words = text.steps.scorecard;
  return (
    <>
      <StepHeading
        eyebrow={words.eyebrow}
        title={words.title}
        intro={words.intro}
      />
      <Scorecard
        sliders={sliders.values}
        look={scorecardLook(draft).light}
        value={withInspirationImages(
          draft.overrides ?? overridesOf(inspiration),
          inspiration,
        )}
        onChange={(overrides) =>
          setDraft({ overrides: withoutInspirationImages(overrides) })
        }
        disabled={submitting}
      />
      <SliderTray
        sections={scorecard(sliders.values)}
        onMove={(id, position) =>
          setDraft({
            sliders: {
              ...sliders,
              values: { ...sliders.values, [id]: position },
            },
          })
        }
        disabled={submitting}
      />
    </>
  );
}
