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
          "Do not open sign-off again; start the waited step instead, or name reviewers if the person asked for a new round.",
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
      'Gets stakeholder approval in one screen, and opens before any approval package is filed. The person picks reviewers, from the workspace\'s saved reviewers or typed, or skips. { chose: "skip" } means the person skipped the sign-off step, so carry on with the plan without it. { chose: "reviewers" } names the reviewers picked while no package was filed: have the presenter file an approval_package for each of them, its audience naming them and their persona and its deck tailored to their goal, then open sign-off again. When the person names reviewers in words, open sign-off with them as reviewers so the person confirms them there. Once a package is filed, picking reviewers starts a round for it, and the person records what each reviewer said: Approve, Feedback or Skip, with notes. That answer records every Approve and Feedback on the round and is each reviewer\'s choice and notes.',
    when: "The plan reaches a stakeholder approval step, or the person wants stakeholders to sign off, or has heard back from them.",
    unless: "The person only wants to look at the package.",
    fields: {
      reviewers: {
        about:
          "The reviewers the person named in words, each with a name and persona and optionally a goal and email, which the screen shows picked for the person to confirm. Leave it out to let the person pick.",
      },
    },
  },
});
