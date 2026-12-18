import { defineDirector, Instruction } from "@corbits-builder/plugin";
import { type } from "arktype";

export default defineDirector({
  input: type({
    "+": "reject",
    instruction: Instruction.default(
      "Publish the saved app on the person's DigitalOcean server, making the server they chose if there is none, prove it answers, and report its address.",
    ),
  }),
  describe: {
    summary:
      "An agent publishes the saved app on the person's server at DigitalOcean, or says whether it is up. The first time, it makes the server they chose and agreed to pay for, in their own account. It keeps the data people entered, and a release that fails to start leaves the previous one running. Its result is a document with the address, to file for the person.",
    when: "The person wants their app published, updated or checked at DigitalOcean, and they chose a server and signed in on digitalocean account.",
    unless:
      "They still have to choose a server, which is digitalocean account; or they want it taken down, which is digitalocean remove.",
    says: {
      doing: "Publishing to your server at DigitalOcean",
      done: "Published to your server at DigitalOcean",
    },
    fields: {
      instruction: {
        about:
          "Publish, or check whether it is up; plus anything the person said that bears on it. The agent has not seen the conversation.",
      },
    },
  },
});
