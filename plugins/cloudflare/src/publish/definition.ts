import { defineDirector, Instruction } from "@corbits-builder/plugin";
import { type } from "arktype";

export default defineDirector({
  input: type({
    "+": "reject",
    instruction: Instruction.default(
      "Publish the saved app on Cloudflare, prove it answers, and report its address.",
    ),
  }),
  describe: {
    summary:
      "An agent publishes the saved app on Cloudflare Workers at its https workers.dev address, keeping the data people entered, or says whether it is up. In a temporary account, the person keeps the app from the Publish tab within the hour. Its result is a document with the address, to file for the person.",
    when: "The person wants their app published or updated on Cloudflare, or asks whether it is up, and a Cloudflare token is saved or they accepted the terms on cloudflare account.",
    unless:
      "Neither is set yet, which is cloudflare account; or they want it taken down, which is cloudflare remove.",
    says: {
      doing: "Publishing to Cloudflare",
      done: "Published to Cloudflare",
    },
    fields: {
      instruction: {
        about:
          "Publish, or check whether it is up; plus anything the person said that bears on it, such as that they kept the app. The agent has not seen the conversation.",
      },
    },
  },
});
