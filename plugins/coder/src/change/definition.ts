import { defineWorkflow, Instruction } from "@corbits-builder/plugin";
import { type } from "arktype";

export default defineWorkflow({
  input: type({
    "+": "reject",
    instruction: Instruction,
    "fresh?": "boolean",
  }),
  describe: {
    says: { doing: "Changing the code", done: "Changed the code" },
    summary:
      'Has the coder make a change the person asked for to the code the project has, built here or imported, starting from the code as last saved and from what the last coder learned of it. It starts at once, with no documents to file or approve. After a later coder change that adds or alters user-facing screens or workflows, tell the person their change is ready and refresh the user manual with writer write (`kind: "user_manual"`) in the same turn; skip it for minor cosmetic or internal tweaks.',
    when: "The person asks for a change to the code the project already has, built here or imported: a fix, an addition or a correction.",
    unless:
      "The project has no code yet: use coder build. Or the person is still unsure what they want and would rather compare options first: for how it looks, have designer mockup make options to compare; otherwise ask them with the question tool.",
    fields: {
      instruction: {
        about:
          "What to change, where, and anything the person said that bears on it. The coder knows nothing of the conversation, so this carries everything it needs.",
      },
      fresh: {
        about:
          "Set it to true only when the person asks for the coder to start over, or the change takes the code in a new direction that the earlier work would mislead. The coder then starts without what the last coder learned. Leave it out for every other change.",
      },
    },
  },
});
