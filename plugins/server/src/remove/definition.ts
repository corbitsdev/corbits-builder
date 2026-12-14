import { defineWorkflow, Instruction } from "@corbits-builder/plugin";
import { type } from "arktype";

export default defineWorkflow({
  // A take-down acts only on what the person agreed to, so it needs no instruction from the
  // coordinator.
  input: type({
    "+": "reject",
    instruction: Instruction.default(
      "Take the app down from the person's server, keeping what people entered, and report that its address stopped answering.",
    ),
  }),
  describe: {
    summary:
      "An agent stops the app on the person's own server. The address stops answering; what people entered stays on the server for a later publish. Its result is a document saying so, to file for the person.",
    when: "The person agreed on publish take-down to take the app off their own server.",
    unless: "Nothing is published on their server.",
    says: {
      doing: "Taking it down from your server",
      done: "Taken down from your server",
      removes: {
        what: "Your app stops answering at its address. The server stays yours, and your hosting provider bills you for it until you cancel it there.",
        entered:
          "What people entered in the app stays on your server, and comes back if you publish again.",
      },
    },
    fields: {
      instruction: {
        about:
          "Leave it out; the take-down is what the person agreed to.",
      },
    },
  },
});
