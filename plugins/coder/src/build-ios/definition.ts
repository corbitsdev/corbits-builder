import { defineWorkflow, Instruction } from "@corbits-builder/plugin";
import { type } from "arktype";
import { IOS_STARTER, STARTERS } from "../contract.ts";

export default defineWorkflow({
  input: type({ "+": "reject", instruction: Instruction }),
  describe: {
    says: { doing: "Building the iOS app", done: "Built the iOS app" },
    summary: `Has a coder build an iOS app for the first time from the filed documents on a Mac, because iOS tooling runs only on macOS. The documents are the assignment. The code starts from the iOS starter: ${STARTERS[IOS_STARTER].about}`,
    when: "The project has no code yet and its requirements or build plan ask for an iOS app.",
    unless:
      "The project already has code: use coder change. Or the app is not an iOS app: use coder build.",
    fields: {
      instruction: {
        about:
          "What to build first and anything the person said that the documents do not record. The coder knows nothing of the conversation.",
      },
    },
  },
});
