import type {
  ChoosableConcept as Concept,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
/**
 * The choice between the filed design concepts: every concept's mockup side
 * by side as it was filed, one picked, a comment on any. The answer names the picked
 * concept's design option, which the person approves later on review. Settles to one line in the
 * conversation once answered.
 */
import { Button } from "@corbits/react-ui";

import { useComposerBridge } from "@corbits-builder/plugin-ui/composer-bridge";
import { ScreenActions } from "@corbits-builder/plugin-ui/screen-actions";
import { ScreenSettled } from "@corbits-builder/plugin-ui/screen-card";
import { Comparison } from "@corbits-builder/plugin-ui/comparison";
import { dockFade } from "@corbits-builder/plugin-ui/dock-fade";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import { text } from "./definition.ts";
import type { Comment, Input, Output } from "./schema.ts";
import styles from "./view.module.css";

export type Host = {
  designConcepts: readonly Concept[];
};

type ChooseOutput = typeof Output.infer;
const NONE: (typeof Comment.infer)[] = [];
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
  return (
    <div className={styles.frame}>
      <PageFrame files={concept.files} title={concept.label} />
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
  comments: readonly (typeof Comment.infer)[],
  details?: string,
): ChooseOutput {
  return {
    concept: concept.label,
    option,
    version: concept.version,
    comments: [
      ...comments.map((comment) => ({
        concept: comment.concept,
        text: comment.text.trim(),
      })),
      ...(details === undefined
        ? []
        : [{ concept: concept.label, text: details }]),
    ],
  };
}

function ConceptComparison({
  concepts,
  picked,
  comments,
  onChoose,
  onComment,
}: {
  concepts: readonly Concept[];
  picked: Concept | undefined;
  comments: readonly (typeof Comment.infer)[];
  onChoose: (concept: Concept) => void;
  onComment: (concept: string, words: string) => void;
}) {
  return (
    <Comparison
      label={text.title}
      chosen={picked?.label}
      onChoose={(label) => {
        const concept = concepts.find((item) => item.label === label);
        if (concept !== undefined) onChoose(concept);
      }}
      comments={{
        label: text.comment,
        maxLength: 1000,
        text: Object.fromEntries(
          comments.map((item) => [item.concept, item.text]),
        ),
        onChange: onComment,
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
  comments: readonly (typeof Comment.infer)[],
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
                comments,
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
  comments,
  onSubmit,
}: {
  picked: Concept | undefined;
  usable: boolean;
  comments: readonly (typeof Comment.infer)[];
  onSubmit: (answer: ChooseOutput) => Promise<boolean>;
}) {
  return (
    <Button
      type="button"
      size="sm"
      disabled={!usable}
      onClick={() => {
        if (picked !== undefined && "option" in picked.approval)
          void onSubmit(chooseAnswer(picked, picked.approval.option, comments));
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
  const comments = draft.comments ?? NONE;
  const picked = host.designConcepts.find(
    (concept) => concept.label === draft.concept,
  );
  // With the prompt box beneath the page, the forward action stands where Send does.
  const bridge = useConceptPrompt(picked, comments, onSubmit);
  const renderPrimaryAction = bridge?.renderPrimaryAction ?? null;
  const hostsPrimaryAction = renderPrimaryAction !== null;
  const comment = (concept: string, words: string) => {
    const others = comments.filter((item) => item.concept !== concept);
    onDraft({
      comments:
        words.trim().length === 0
          ? others
          : [...others, { concept, text: words }],
    });
  };
  const usable = picked !== undefined && "option" in picked.approval;
  const note =
    picked !== undefined && "unavailable" in picked.approval
      ? picked.approval.unavailable
      : undefined;
  const forward = (
    <ForwardButton
      picked={picked}
      usable={usable}
      comments={comments}
      onSubmit={onSubmit}
    />
  );

  return (
    <section
      className={styles.choose}
      data-slot="design-choice"
      aria-label={text.title}
    >
      <div className={`${styles.stage} ${dockFade.scroller}`}>
        {input.note === undefined ? null : (
          <p className={styles.note}>{input.note}</p>
        )}
        <ConceptComparison
          concepts={host.designConcepts}
          picked={picked}
          comments={comments}
          onChoose={(concept) =>
            onDraft({ concept: concept.label, version: concept.version })
          }
          onComment={comment}
        />
      </div>
      {/* With the forward action in the prompt box, the bar stands only to say why a pick can't
          be used, so no empty strip is left under the concepts. */}
      {!hostsPrimaryAction || note !== undefined ? (
        <div className={styles.bar}>
          <ScreenActions note={note}>
            {!hostsPrimaryAction ? forward : null}
          </ScreenActions>
        </div>
      ) : null}
      {/* In the box it stands only once it can be used; until then the box's own Send waits. */}
      {renderPrimaryAction?.(usable ? forward : null)}
    </section>
  );
}

export default ConceptChoice;
