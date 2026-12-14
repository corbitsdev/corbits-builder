import { defineWorkflow, Instruction } from "@corbits-builder/plugin";
import { type } from "arktype";

export default defineWorkflow({
  input: type({
    "+": "reject",
    instruction: Instruction.default(
      "Publish the saved app on the person's server, prove it answers, and report its address.",
    ),
  }),
  describe: {
    summary:
      "An agent publishes the saved app on the person's own server, readying the server the first time and keeping the data people entered, or says whether it is up. A release that fails to start leaves the previous one running. Its result is a document with the address, to file for the person.",
    when: "The person wants their app published, updated or checked on their own server.",
    unless:
      "No server is connected yet, which is server connect; or they want it taken down, which is server remove.",
    says: {
      doing: "Publishing to your server",
      done: "Published to your server",
    },
    fields: {
      instruction: {
        about:
          "Publish, or check whether it is up; plus anything the person said that bears on it, such as that they opened the server's firewall. The agent has not seen the conversation.",
      },
    },
  },
});
