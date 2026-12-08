/** The scorecard in the plugin space, with its comments kept in the host's draft. */
import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
import {
  ScreenSettled,
  ScreenSettledLine,
} from "@corbits-builder/plugin-ui/screen-card";
import type { ScorecardInput, ScorecardOutput } from "./schema.ts";
import { Scorecard } from "./scorecard.tsx";
import { text } from "./text.ts";

type Props = ScreenViewProps<ScorecardInput, ScorecardOutput, ScorecardInput>;

export default function ScorecardView({
  prepared: { input },
  draft,
  setDraft,
  submitting,
  answer,
}: Props) {
  if (answer?.decision === "approved")
    return <ScreenSettledLine>{text.approved}</ScreenSettledLine>;
  if (answer !== undefined)
    return (
      <ScreenSettled
        asked={text.asked}
        answer={text.changes(answer.comments.length)}
      />
    );
  return (
    <Scorecard
      positions={input.positions}
      {...(input.also === undefined ? {} : { also: input.also })}
      {...(input.updated === undefined ? {} : { updated: input.updated })}
      comments={draft.comments ?? []}
      onComments={(comments) =>
        setDraft((current) => ({ ...current, comments }))
      }
      disabled={submitting}
    />
  );
}
