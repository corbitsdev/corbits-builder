import { defineWorkflow, Instruction } from "@corbits-builder/plugin";
import { type } from "arktype";

export default defineWorkflow({
  input: type({ "+": "reject", instruction: Instruction }),
  describe: {
    says: {
      doing: "Drafting your app's main screen",
      done: "Drafted your app's main screen",
    },
    summary:
      "Has an agent draft one plain, populated page of the person's app from the project's product requirements: the screen the person who uses the app spends the most time on. The page is one HTML document that takes its colors, font and corners from the theme's CSS variables. It is saved in the project as its sample page, not filed as a design option.",
    when: "The product requirements are filed for something people use on a screen, such as a web app, a phone app or a desktop program, and its look is to be chosen on a page of its own; or the person wants its sample page drafted again.",
    unless:
      "The person wants design options to compare, try or approve: use designer mockup.",
    fields: {
      instruction: {
        about:
          "What the app is for, who uses it and anything the person said about its main screen. The agent knows nothing of the conversation and reads only the project's documents, so this carries what they do not say.",
      },
    },
  },
});
