/** The scorecard in the plugin space, with its comments kept in the host's draft. */
import { useState } from "react";
import {
  withWriting,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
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
  const [comments, setComments] = useState<Comments>({
    comments: draft.comments ?? [],
    writing: null,
  });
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
      comments={comments}
      onComments={(value) => {
        setComments(value);
        setDraft((current) => ({
          ...current,
          comments: [...withWriting(value)],
        }));
      }}
      disabled={submitting}
    />
  );
}
