import { defineDirector, Instruction } from "@corbits-builder/plugin";
import { type } from "arktype";

export default defineDirector({
  // A take-down acts only on what the person agreed to, so it needs no instruction from the
  // coordinator.
  input: type({
    "+": "reject",
    instruction: Instruction.default(
      "Delete the server Builder made at DigitalOcean, with the app on it, and report that it is gone.",
    ),
  }),
  describe: {
    summary:
      "An agent deletes the server Builder made at DigitalOcean. The app stops answering, everything on the server goes with it, including what people entered, and billing stops. Publishing again starts with choosing a new server. Its result is a document saying so, to file for the person.",
    when: "The person agreed on publish take-down to take the app off DigitalOcean.",
    unless: "Nothing is published or held at DigitalOcean.",
    says: {
      doing: "Deleting your server at DigitalOcean",
      done: "Your server at DigitalOcean is deleted",
      removes: {
        title: "Delete DigitalOcean server",
        what: "Builder deletes your server at DigitalOcean, and your app stops answering at its address.",
        entered:
          "Everything on the server goes with it, including what people entered in the app, and it can't be brought back.",
      },
    },
    fields: {
      instruction: {
        about: "Leave it out; the take-down is what the person agreed to.",
      },
    },
  },
});
