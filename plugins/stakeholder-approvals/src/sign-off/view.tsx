import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
import { useComposerBridge } from "@corbits-builder/plugin-ui/composer-bridge";
import {
  ScreenCard,
  ScreenSettled,
} from "@corbits-builder/plugin-ui/screen-card";
import { Suspense } from "react";
import { Note } from "../notes.tsx";
import type { Resources } from "../resources.tsx";
import { openRound, type ReviewerInput } from "../rounds.ts";
import { text } from "../text.ts";
import signOff, { chose } from "./definition.ts";
import { PickReviewers } from "./pick-reviewers.tsx";
import { Responses } from "./responses.tsx";
import type { Input, Output } from "./schema.ts";

type Answer = typeof Output.infer;
type Prepared = ReturnType<NonNullable<typeof signOff.fromProject>>;
type Props = ScreenViewProps<typeof Input.infer, Answer, Prepared, Resources>;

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
      answer !== undefined
        ? undefined
        : round !== undefined
          ? text.signOff.describeChanges
          : text.signOff.nameSomeone,
  });
  if (answer !== undefined)
    return (
      <ScreenSettled asked={text.signOff.answered} answer={chose(answer)} />
    );
  const onSubmit = async (value: Answer) => {
    await props.submit(value);
  };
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
          <ScreenCard title={text.signOff.pickHeading}>
            <Note role="status">{text.round.loading}</Note>
          </ScreenCard>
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
        <ScreenCard title={title} hint={text.signOff.lead}>
          <Note role="status">{text.signOff.readingDecks}</Note>
        </ScreenCard>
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
