import { defineScreen } from "@corbits-builder/plugin";
import { type } from "arktype";

export default defineScreen({
  input: type({ "+": "reject" }),
  output: type({ "+": "reject", verdict: "'read' | 'pass'" }),
  describe: {
    summary: "Asks the person whether the panel reads the work or passes.",
    when: "The panel could read the work.",
    unless: "The panel has read the work.",
    fields: {},
  },
  // Pass leaves the step skipped; this screen says nothing about settling.
  declines: ({ verdict }) => verdict === "pass",
});
