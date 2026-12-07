import { defineWorkflow, Instruction } from "@corbits-builder/plugin";
import { DesignConcept } from "@corbits-builder/schemas/artifact";
import { type } from "arktype";
import manifest from "../../package.json";
import { conceptsAbout } from "../default-looks.ts";

export default defineWorkflow({
  input: type({
    "+": "reject",
    instruction: Instruction,
    lookIdeas: "string > 0",
    concepts: DesignConcept.array().atLeastLength(1).atMostLength(5),
    "createTheme?": "true",
    "audience?": "string > 0",
    "screens?": type("string > 0").array().atLeastLength(1),
  }),
  describe: {
    says: {
      doing: "Making the {thing} mockup",
      done: "Made the {thing} mockup",
    },
    summary:
      "Has a designer build an interactive, responsive HTML interface for each concept (web app, operations console, mobile app, marketing site, or internal tool) and file it as a design option. Requires filed requirements, an existing app, or audience and screens.",
    when: "The person wants to see how an interface could look: a design, options to compare, or another pass on a concept.",
    unless:
      "They want something already built changed, or to pick fonts or colours on a screen.",
    fields: {
      instruction: {
        about:
          "Share what the user wants built, who uses it, and key workflows without prescribing colors, visual styles, or sidebar/panel layouts that the user did not ask for.",
      },
      lookIdeas: {
        about:
          "Only the user's own exact aesthetic words when they gave any; otherwise write 'Left to the designer' without inventing colors, dark mode, or layout styles.",
      },
      concepts: { about: conceptsAbout(manifest.builder.design.looks) },
      createTheme: {
        about: "Optional legacy flag; leave omitted.",
      },
      audience: {
        about:
          "Who uses the interface and what they come to it for, in a sentence, when the project has no filed requirements and no app to design from.",
      },
      screens: {
        about:
          "Each screen to design and what it is for, one per entry, when the project has no filed requirements and no app to design from.",
      },
    },
  },
});
