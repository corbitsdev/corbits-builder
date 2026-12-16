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
import { useCallback, useState } from "react";
import { Button } from "@corbits/react-ui";

import { useComposerBridge } from "@corbits-builder/plugin-ui/composer-bridge";
import { ScreenActions } from "@corbits-builder/plugin-ui/screen-actions";
import { ScreenSettled } from "@corbits-builder/plugin-ui/screen-card";
import { Comparison } from "@corbits-builder/plugin-ui/comparison";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import { text as tweakText } from "../tweak/definition.ts";
import { TweakPanel } from "../tweak/panel.tsx";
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
  act: Props["act"];
  submitting: boolean;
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
      act={props.act}
      submitting={props.submitting}
    />
  );
}

function ConceptBody({
  concept,
  open,
  act,
  submitting,
  onToggle,
  onClose,
}: {
  concept: Concept;
  open: boolean;
  act: Props["act"];
  submitting: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  const option =
    "option" in concept.approval ? concept.approval.option : undefined;
  return (
    <div className={styles.frame}>
      <PageFrame files={concept.files} title={concept.label} />
      {open && option !== undefined && act !== undefined ? (
        <TweakPanel
          design={option}
          act={act}
          busy={submitting}
          onClose={onClose}
        />
      ) : null}
      <div className={styles.links}>
        {option === undefined || act === undefined ? null : (
          <button
            type="button"
            className={styles.tweak}
            aria-expanded={open}
            onClick={onToggle}
          >
            {tweakText.open}
          </button>
        )}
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
  tweaking,
  act,
  submitting,
  onChoose,
  onComment,
  onToggleTweak,
  onCloseTweak,
}: {
  concepts: readonly Concept[];
  picked: Concept | undefined;
  comments: readonly (typeof Comment.infer)[];
  tweaking: string | null;
  act: Props["act"];
  submitting: boolean;
  onChoose: (concept: Concept) => void;
  onComment: (concept: string, words: string) => void;
  onToggleTweak: (label: string) => void;
  onCloseTweak: () => void;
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
      items={concepts.map((concept) => {
        const open = tweaking === concept.label;
        return {
          id: concept.label,
          title: concept.label,
          note: concept.direction,
          body: (
            <ConceptBody
              concept={concept}
              open={open}
              act={act}
              submitting={submitting}
              onToggle={() => onToggleTweak(concept.label)}
              onClose={onCloseTweak}
            />
          ),
        };
      })}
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
  act,
  submitting,
}: ChooseProps) {
  // The concept whose look panel is open, by its label.
  const [tweaking, setTweaking] = useState<string | null>(null);
  const close = useCallback(() => setTweaking(null), []);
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
      <div className={styles.stage}>
        {input.note === undefined ? null : (
          <p className={styles.note}>{input.note}</p>
        )}
        <ConceptComparison
          concepts={host.designConcepts}
          picked={picked}
          comments={comments}
          tweaking={tweaking}
          act={act}
          submitting={submitting}
          onChoose={(concept) =>
            onDraft({ concept: concept.label, version: concept.version })
          }
          onComment={comment}
          onToggleTweak={(label) =>
            setTweaking(tweaking === label ? null : label)
          }
          onCloseTweak={close}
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
