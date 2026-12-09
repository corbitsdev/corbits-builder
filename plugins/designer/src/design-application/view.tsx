import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
/**
 * The design application: the person's own sample page drawn six times, once in each quick
 * design, as cards to take one whole, under a question in the prompt box about what inspiration the
 * person has; then, on a way to a design of their own, one step at a time. Words sent from the
 * prompt box go with a pick as its details, or alone as the person's ideas. Settles to one line in
 * the conversation once answered.
 */
import { useContext, useEffect, useMemo, type ComponentType } from "react";
import {
  ScreenActions,
  ScreenRow,
  usePromptAsk,
  usePromptPlaceholder,
  usePromptSend,
  usePromptToken,
  type PromptToken,
} from "@corbits-builder/plugin-ui/screen-actions";
import { ScreenSettled } from "@corbits-builder/plugin-ui/screen-card";
import type { FrameProps } from "../review/view.tsx";
import { chosenOf, text, type Prepared } from "./definition.ts";
import { pathChange, stepOf } from "./guided.ts";
import { answerOf, askingOf, pickedOf } from "./inspiration.ts";
import { pageWithLook } from "./page-look.ts";
import { QuickPick } from "./quick-pick.tsx";
import { quickDesigns } from "./quick-designs.ts";
import { CLEARED, type Input, type Output } from "./schema.ts";
import { DesignStep } from "./steps.tsx";
import styles from "./view.module.css";

export type Host = { mockupFrame: ComponentType<FrameProps> };

type Answer = typeof Output.infer;
type Props = ScreenViewProps<typeof Input.infer, Answer, Prepared, Host>;
type Part = Pick<Props, "draft" | "setDraft" | "submit" | "submitting"> & {
  sample: string;
  Frame: Host["mockupFrame"];
};

// The frame draws a page from a design bundle's files, where the page is this one.
const PAGE = "designs/index.html";

// The frame reports screens, the screen shown and tagged places; a preview needs none of them.
const ignore = () => undefined;

export function DesignApplication(props: Props) {
  const {
    answer,
    draft,
    setDraft,
    prepared: { data, resources },
  } = props;
  // The prompt box sends the answer, so the page's own row stands only to say why it was not sent.
  const row = useContext(ScreenRow);
  // A reopened screen starts on the saved choice, kept from then on as any other draft.
  const unstarted = draft.path === undefined;
  useEffect(() => {
    if (unstarted && data.saved !== null) setDraft(data.saved);
  }, [unstarted, data.saved, setDraft]);
  if (answer !== undefined)
    return <ScreenSettled asked={text.asked} answer={chosenOf(answer)} />;
  if (data.sample === null)
    return <p className={styles.note}>{text.noSample}</p>;
  const part: Part = {
    sample: data.sample,
    Frame: resources.mockupFrame,
    draft,
    setDraft,
    submit: props.submit,
    submitting: props.submitting,
  };
  const step = stepOf(draft);
  const failed = row !== null && row.fault !== null && row.fault !== undefined;
  return (
    <section
      className={styles.application}
      data-slot="design-application"
      aria-label={text.title}
    >
      <div className={styles.stage}>
        {step === undefined && <QuickDesigns {...part} />}
        {step !== undefined && <DesignStep step={step} {...part} />}
      </div>
      {failed && (
        <div className={styles.bar}>
          <ScreenActions />
        </div>
      )}
    </section>
  );
}

function QuickDesigns({
  sample,
  Frame,
  draft,
  setDraft,
  submit,
  submitting,
}: Part) {
  // Each card's page is rebuilt only when the sample changes, so a pick never reloads the frames.
  const designs = useMemo(
    () =>
      quickDesigns.map((design) => ({
        id: design.id,
        name: design.name,
        preview: (
          <span className={styles.preview} inert>
            <span className={styles.page}>
              <Frame
                files={{ [PAGE]: pageWithLook(sample, design.look) }}
                device="desktop"
                tagging={false}
                onScreens={ignore}
                onShown={ignore}
                onTag={ignore}
              />
            </span>
          </span>
        ),
      })),
    [sample, Frame],
  );
  const picked = pickedOf(draft);
  const asking = askingOf(draft);
  const clear = () => setDraft({ design: CLEARED });
  const choose = (way: string) => {
    if (way === "quick" && picked !== undefined) return;
    if (way === "quick" || way === "guided" || way === "inspiration")
      setDraft(pathChange(way));
  };
  usePromptAsk({
    ...text.ask,
    options: asking.options,
    chosen: asking.chosen,
    disabled: submitting,
    onPick: choose,
  });
  let chip: PromptToken | undefined;
  if (asking.chip !== undefined)
    chip = { label: asking.chip, disabled: submitting, onRemove: clear };
  usePromptToken(chip);
  usePromptPlaceholder(asking.placeholder);
  usePromptSend((words) => {
    const sent = answerOf(draft, words);
    if (sent === undefined) return false;
    if ("answer" in sent) return submit(sent.answer);
    setDraft(sent.draft);
    return true;
  }, asking.label);

  return (
    <>
      <header className={styles.intro}>
        <h2 className={styles.heading}>{text.title}</h2>
        <p className={styles.note}>{text.intro}</p>
      </header>
      <QuickPick
        words={{ label: text.title }}
        designs={designs}
        selectedDesignId={picked?.id ?? null}
        onSelectDesign={(id) => {
          if (id === null) clear();
          else setDraft({ path: "quick", design: id });
        }}
      />
    </>
  );
}

export default DesignApplication;
