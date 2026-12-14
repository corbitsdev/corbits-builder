import { defineScreen } from "@corbits-builder/plugin";
import {
  latestRound,
  parseRounds,
  parseWorkspaceReviewers,
  ROUNDS_VALUE,
  roundsToJson,
  WORKSPACE_REVIEWERS_SETTING,
} from "../rounds.ts";
import { text } from "../text.ts";
import { Input, Output } from "./schema.ts";

type Answer = typeof Output.infer;

// What the conversation's map says the person chose.
export function chose(output: Answer) {
  if ("roundId" in output)
    return output.reviewers
      .map((reviewer) => text.signOff.said(reviewer.name, reviewer.choice))
      .join(", ");
  if (output.chose === "skip") return text.signOff.skipped;
  return text.signOff.picked(output.reviewers.map(({ name }) => name));
}

export default defineScreen({
  places: {
    "prompt-box": { size: "md" },
  },
  input: Input,
  output: Output,
  validate: (input, _data, values) => {
    if (input.reviewers !== undefined) return [];
    if (latestRound(parseRounds(values[ROUNDS_VALUE]))?.status !== "settled")
      return [];
    return [
      {
        field: "reviewers",
        problem: "Stakeholder sign-off is already settled.",
        otherwise:
          "Start the waited step instead, or name reviewers if the person asked for a new round.",
      },
    ];
  },
  fromProject: ({ reviewers }, project) => ({
    reviewers,
    rounds: parseRounds(project.value(ROUNDS_VALUE)),
    workspaceReviewers: parseWorkspaceReviewers(
      project.setting(WORKSPACE_REVIEWERS_SETTING),
    ),
  }),
  writes: {
    [ROUNDS_VALUE]: (output) =>
      "rounds" in output && output.rounds !== undefined
        ? roundsToJson(output.rounds)
        : undefined,
  },
  // A skip declines the step instead, and picked reviewers or Feedback leave it open.
  settles: (output) =>
    "roundId" in output &&
    output.reviewers.every(({ choice }) => choice !== "feedback"),
  declines: (output) => "chose" in output && output.chose === "skip",
  describe: {
    says: {
      label: () => text.signOff.answered,
      chose,
    },
    summary:
      'The person picks reviewers, from saved ones or typed, or skips. { chose: "skip" } skips the sign-off step. { chose: "reviewers" } while no approval package is filed: have the presenter make one for each reviewer, its audience naming them and their persona (such as Brian Fox, technical CTO), then open sign-off again. Once a package is filed, picking reviewers starts a round, and the person records each reviewer\'s Approve, Feedback or Skip, with notes; the answer is those choices and notes.',
    when: "The plan reaches a stakeholder approval step, or the person wants stakeholders to sign off, or has heard back from them.",
    unless: "The person only wants to look at the package.",
    fields: {
      reviewers: {
        about:
          "Reviewers the person named in words, each with a name, a persona and optionally a goal and email, shown picked for the person to confirm. Leave it out to let the person pick.",
      },
    },
  },
});
