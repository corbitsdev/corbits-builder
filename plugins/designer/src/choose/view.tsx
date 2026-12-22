import type {
  ChoosableConcept as Concept,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
/**
 * The choice between the filed design concepts: every concept's mockup side
 * by side as it was filed, one picked, and what to change in it written in the prompt box. The
 * answer names the picked concept's design option, which the person approves later on review.
 * Settles to one line in the conversation once answered.
 */
import { Button } from "@corbits/react-ui";

import { useComposerBridge } from "@corbits-builder/plugin-ui/composer-bridge";
import { SizedFrame, sizesFor } from "@corbits-builder/plugin-ui/design-size";
import { ScreenActions } from "@corbits-builder/plugin-ui/screen-actions";
import { ScreenSettled } from "@corbits-builder/plugin-ui/screen-card";
import { Comparison } from "@corbits-builder/plugin-ui/comparison";
import { PageFoot, usePageGround } from "@corbits-builder/plugin-ui/page";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import { text } from "./definition.ts";
import type { Input, Output } from "./schema.ts";
import styles from "./view.module.css";

export type Host = {
  designConcepts: readonly Concept[];
};

type ChooseOutput = typeof Output.infer;
type Props = ScreenViewProps<
  typeof Input.infer,
  ChooseOutput,
  typeof Input.infer,
  Host
>;

type ChooseProps = {
  prepared: Props["prepared"];
  draft: Props["draft"];
  onDraft: (change: Partial<ChooseOutput>) => void;
  onSubmit: (answer: ChooseOutput) => Promise<boolean>;
};

function ConceptChoice(props: Props) {
  const {
    answer,
    prepared: { resources: host },
  } = props;
  if (answer !== undefined)
    return (
      <ScreenSettled
        asked={text.asked}
        answer={text.chosen(answer.concept, answer.comments.length)}
      />
    );
  if (host === undefined || host.designConcepts.length === 0)
    return <p className={styles.hint}>{text.noConcepts}</p>;
  return (
    <Choose
      prepared={props.prepared}
      draft={props.draft}
      onDraft={(change) => props.setDraft(change)}
      onSubmit={(value) => props.submit(value)}
    />
  );
}

function ConceptBody({ concept }: { concept: Concept }) {
  const page = <PageFrame files={concept.files} title={concept.label} />;
  const size = sizesFor(concept.files)?.[0];
  return (
    <div className={styles.frame}>
      {size === undefined ? page : <SizedFrame size={size}>{page}</SizedFrame>}
      <div className={styles.links}>
        <a className={styles.download} href={concept.files.download}>
          {text.download}
        </a>
      </div>
    </div>
  );
}

function chooseAnswer(
  concept: Concept,
  option: string,
  details?: string,
): ChooseOutput {
  return {
    concept: concept.label,
    option,
    version: concept.version,
    comments:
      details === undefined ? [] : [{ concept: concept.label, text: details }],
  };
}

function ConceptComparison({
  concepts,
  picked,
  onChoose,
}: {
  concepts: readonly Concept[];
  picked: Concept | undefined;
  onChoose: (concept: Concept) => void;
}) {
  return (
    <Comparison
      label={text.title}
      chosen={picked?.label}
      onChoose={(label) => {
        const concept = concepts.find((item) => item.label === label);
        if (concept !== undefined) onChoose(concept);
      }}
      items={concepts.map((concept) => ({
        id: concept.label,
        title: concept.label,
        note: concept.direction,
        body: <ConceptBody concept={concept} />,
      }))}
    />
  );
}

function useConceptPrompt(
  picked: Concept | undefined,
  onSubmit: (answer: ChooseOutput) => Promise<boolean>,
) {
  return useComposerBridge({
    placeholder:
      picked === undefined ? undefined : text.addDetails(picked.label),
    // Words sent from the prompt box after a pick go with it, as a comment on the concept picked.
    send:
      picked !== undefined && "option" in picked.approval
        ? (words) => {
            if (!("option" in picked.approval)) return false;
            // Enter in an empty box sends the pick alone, with no comment to go with it.
            const details = words.trim();
            void onSubmit(
              chooseAnswer(
                picked,
                picked.approval.option,
                details === "" ? undefined : details,
              ),
            );
            return true;
          }
        : undefined,
  });
}

function ForwardButton({
  picked,
  usable,
  onSubmit,
}: {
  picked: Concept | undefined;
  usable: boolean;
  onSubmit: (answer: ChooseOutput) => Promise<boolean>;
}) {
  return (
    <Button
      type="button"
      size="sm"
      disabled={!usable}
      onClick={() => {
        if (picked !== undefined && "option" in picked.approval)
          void onSubmit(chooseAnswer(picked, picked.approval.option));
      }}
    >
      {picked === undefined ? text.choose : text.use(picked.label)}
    </Button>
  );
}

function Choose({
  prepared: { input, resources: host },
  draft,
  onDraft,
  onSubmit,
}: ChooseProps) {
  const picked = host.designConcepts.find(
    (concept) => concept.label === draft.concept,
  );
  usePageGround("frame");
  // With the prompt box beneath the page, the forward action stands where Send does.
  const bridge = useConceptPrompt(picked, onSubmit);
  const renderPrimaryAction = bridge?.renderPrimaryAction ?? null;
  const hostsPrimaryAction = renderPrimaryAction !== null;
  const usable = picked !== undefined && "option" in picked.approval;
  const note =
    picked !== undefined && "unavailable" in picked.approval
      ? picked.approval.unavailable
      : undefined;
  const forward = (
    <ForwardButton picked={picked} usable={usable} onSubmit={onSubmit} />
  );

  return (
    <section
      className={styles.choose}
      data-slot="design-choice"
      aria-label={text.title}
    >
      {input.note === undefined ? null : (
        <p className={styles.note}>{input.note}</p>
      )}
      <ConceptComparison
        concepts={host.designConcepts}
        picked={picked}
        onChoose={(concept) =>
          onDraft({ concept: concept.label, version: concept.version })
        }
      />
      {/* With the forward action in the prompt box, the bar stands only to say why a pick can't
          be used, so no empty bar floats over the concepts. */}
      {!hostsPrimaryAction || note !== undefined ? (
        <PageFoot>
          <div className={styles.bar}>
            <ScreenActions note={note}>
              {!hostsPrimaryAction ? forward : null}
            </ScreenActions>
          </div>
        </PageFoot>
      ) : null}
      {/* In the box it stands only once it can be used; until then the box's own Send waits. */}
      {renderPrimaryAction?.(usable ? forward : null)}
    </section>
  );
}

export default ConceptChoice;
