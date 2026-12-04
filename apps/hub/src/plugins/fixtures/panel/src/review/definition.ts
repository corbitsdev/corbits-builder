import { defineWorkflow, Instruction } from "@corbits-builder/plugin";
import { type } from "arktype";

export default defineWorkflow({
  input: type({ "+": "reject", instruction: Instruction }),
  describe: {
    summary: "Has the panel read the work and report what each reviewer says.",
    when: "The person wants the work reviewed by the panel.",
    unless: "They want the work changed.",
    fields: {
      instruction: { about: "What the panel reads and what it reports." },
    },
  },
});
