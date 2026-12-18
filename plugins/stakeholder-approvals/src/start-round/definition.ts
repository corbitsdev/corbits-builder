import { defineIntent } from "@corbits-builder/plugin";
import { type } from "arktype";
import {
  createRound,
  openRound,
  parseStoredRounds,
  ReviewersList,
  ROUNDS_VALUE,
  roundsToJson,
} from "../rounds.ts";

const Input = type({
  "+": "reject",
  packageVersion: "number.integer > 0",
  reviewers: ReviewersList,
});

export default defineIntent({
  says: "The person started a stakeholder approval round.",
  input: Input,
  describe: {
    fields: {
      packageVersion: {
        about: "The filed approval_package version being reviewed.",
      },
      reviewers: {
        about: "The reviewers invited to sign off on the package.",
      },
    },
  },
  writes: [ROUNDS_VALUE],
  run: (project, input) => {
    const existing = parseStoredRounds(project.value(ROUNDS_VALUE));
    const current = openRound(existing);
    if (
      current !== undefined &&
      current.packageVersion === input.packageVersion
    ) {
      return { saves: [] };
    }
    const round = createRound(
      input.packageVersion,
      input.reviewers,
      project.now,
    );
    return {
      saves: [
        {
          name: ROUNDS_VALUE,
          value: roundsToJson([...existing, round]),
        },
      ],
    };
  },
});
