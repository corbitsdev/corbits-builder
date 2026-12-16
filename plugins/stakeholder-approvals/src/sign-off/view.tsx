import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
import { ScreenActions } from "@corbits-builder/plugin-ui/screen-actions";
import { ScreenSettled } from "@corbits-builder/plugin-ui/screen-card";
import { useComposerBridge } from "@corbits-builder/plugin-ui/composer-bridge";
import { Suspense } from "react";
import { Fault, Note } from "../notes.tsx";
import type { Resources } from "../resources.tsx";
import { openRound, type ReviewerInput } from "../rounds.ts";
import { text } from "../text.ts";
import signOff, { chose } from "./definition.ts";
import { PickReviewers } from "./pick-reviewers.tsx";
import { Responses } from "./responses.tsx";
import type { Input } from "./schema.ts";
import { SKIPPED, SkipButton, type SignOffAnswer } from "./skip.tsx";
import { StageCard } from "./stage-card.tsx";

type Prepared = ReturnType<NonNullable<typeof signOff.fromProject>>;
type Props = ScreenViewProps<
  typeof Input.infer,
  SignOffAnswer,
  Prepared,
  Resources
>;

export function SignOffScreen(props: Props) {
  const {
    prepared: { data, resources },
    submitting,
    fault,
    answer,
  } = props;
  const round = answer === undefined ? openRound(data.rounds) : undefined;
  useComposerBridge({
    placeholder:
      answer === undefined && round !== undefined
        ? text.signOff.describeChanges
        : undefined,
  });
  if (answer !== undefined)
    return (
      <ScreenSettled asked={text.signOff.answered} answer={chose(answer)} />
    );
  const onSubmit = async (value: SignOffAnswer) => {
    await props.submit(value);
  };
  const faultNote = fault === undefined ? null : <Fault>{fault}</Fault>;
  if (round === undefined) {
    const onStartRound =
      props.act === undefined
        ? undefined
        : async (
            packageVersion: number,
            reviewers: readonly ReviewerInput[],
          ) => {
            await props.act?.("start-round", { packageVersion, reviewers });
          };
    return (
      <Suspense
        fallback={
          <StageCard
            title={text.signOff.pickHeading}
            hint={text.signOff.pickLead}
            actions={
              <ScreenActions note={faultNote} declines>
                <SkipButton
                  disabled={submitting}
                  onSkip={() => void onSubmit(SKIPPED)}
                />
              </ScreenActions>
            }
          >
            <Note role="status">{text.round.loading}</Note>
          </StageCard>
        }
      >
        <PickReviewers
          documents={resources.documents}
          saved={data.workspaceReviewers}
          named={data.reviewers ?? []}
          onStartRound={onStartRound}
          onSubmit={onSubmit}
          submitting={submitting}
          fault={fault}
        />
      </Suspense>
    );
  }
  const [only, ...others] = round.reviewers;
  const title =
    only !== undefined && others.length === 0
      ? text.signOff.ready(only.name)
      : text.signOff.heading;
  return (
    <Suspense
      fallback={
        <StageCard
          title={title}
          hint={text.signOff.lead}
          actions={
            <ScreenActions note={faultNote} declines>
              <SkipButton
                label={text.signOff.skipSignOff}
                disabled={submitting}
                onSkip={() => void onSubmit(SKIPPED)}
              />
            </ScreenActions>
          }
        >
          <Note role="status">{text.signOff.readingDecks}</Note>
        </StageCard>
      }
    >
      <Responses
        title={title}
        round={round}
        rounds={data.rounds}
        documents={resources.documents}
        onSubmit={onSubmit}
        submitting={submitting}
        fault={fault}
      />
    </Suspense>
  );
}

export default SignOffScreen;
