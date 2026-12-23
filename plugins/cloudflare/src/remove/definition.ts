import { defineDirector, Instruction } from "@corbits-builder/plugin";
import { type } from "arktype";

export default defineDirector({
  // A take-down starts on what the person agreed to and nothing else, so it needs no words of the
  // coordinator's.
  input: type({
    "+": "reject",
    instruction: Instruction.default(
      "Take the app down from Cloudflare, keeping its database, and report that its address stopped answering.",
    ),
  }),
  describe: {
    summary:
      "An agent deletes the app's worker on Cloudflare with the person's own token. The address stops answering; the database and what people entered stay in their account. An app in a temporary account stays until Cloudflare removes it. Its result is a document saying so, to file for the person.",
    when: "The person agreed on publish take-down to take the app off Cloudflare.",
    unless: "Nothing is published on Cloudflare.",
    says: {
      doing: "Taking it down from Cloudflare",
      done: "Taken down from Cloudflare",
      removes: {
        title: "Take down from Cloudflare",
        what: "Your app stops answering at its address.",
        entered:
          "What people entered in the app stays in your Cloudflare account.",
      },
    },
    fields: {
      instruction: {
        about: "Leave it out; the take-down is what the person agreed to.",
      },
    },
  },
});
