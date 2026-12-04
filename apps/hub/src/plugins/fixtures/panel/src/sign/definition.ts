import { defineScreen } from "@corbits-builder/plugin";
import { type } from "arktype";

export default defineScreen({
  input: type({ "+": "reject" }),
  output: type({ "+": "reject", verdict: "'approve' | 'feedback' | 'skip'" }),
  describe: {
    summary: "Asks the person to sign off on the work or send feedback.",
    when: "The work is ready for sign-off.",
    unless: "The work is not done.",
    fields: {},
  },
  // Feedback keeps the step open for another round.
  settles: ({ verdict }) => verdict === "approve",
  // Skip leaves the step skipped, as declining it on the plan does.
  declines: ({ verdict }) => verdict === "skip",
});
