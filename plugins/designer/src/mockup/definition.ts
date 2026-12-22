import { defineDirector, Instruction } from "@corbits-builder/plugin";
import { DesignConcept } from "@corbits-builder/schemas/artifact";
import { type } from "arktype";
import plugin from "../../plugin.ts";
import { conceptsAbout } from "../default-looks.ts";

// Each form factor by name, or whole when the project writes its own.
export const FormFactorsGiven = type("string > 0")
  .or({
    is: "string > 0",
    "platform?": "string",
    "drop?": "true",
    "platforms?": "Record<string, string>",
    "[string]": "unknown",
  })
  .array();
export type FormFactorsGiven = typeof FormFactorsGiven.infer;

export default defineDirector({
  input: type({
    "+": "reject",
    instruction: Instruction,
    lookIdeas: "string > 0",
    concepts: DesignConcept.array().exactlyLength(1),
    "createTheme?": "true",
    "anotherDesign?": "true",
    "idea?": "true",
    "audience?": "string > 0",
    "screens?": type("string > 0").array().atLeastLength(1),
    "formFactors?": FormFactorsGiven,
  }),
  describe: {
    says: {
      doing: "Making your design",
      done: "Made your design",
    },
    summary:
      "Has a designer make one design, every screen from phone to desktop width, filed as a design option the person reviews, compares and chooses. With idea, it is one static screen, made in minutes, for picking a direction.",
    when: "The person wants to see how an interface could look, a few ideas or directions to pick from, full designs to compare, or a design changed. Always give formFactors, web-app too: it tells the designer what kind of screen to design for, so a phone app is not drawn as a web page.",
    unless:
      "They want something already built changed, or to choose fonts or colors themselves on designer design-application.",
    fields: {
      instruction: {
        about:
          "What to design or change. The designer reads only the filed documents and this text, so say what the interface is, what it is for and who uses it when no document does, and for something that exists, its screens and what they show.",
      },
      lookIdeas: {
        about:
          "What the person said about the look, in their words: notes they typed on designer design-application, a look they described, or that they left the look to Builder. When they said nothing else about it, say so.",
      },
      concepts: { about: conceptsAbout(plugin.design.looks) },
      createTheme: {
        about:
          "true when the look is the person's own or their brand's rather than one of the themes: the designer makes its theme from the direction and their words. Set it on every pass of that design. Start with a one-screen sample: pass idea too, open designer review, and keep idea while they ask for changes. Once they approve the sample, make the full design with the same label and no idea, even when the plan shows this step done.",
      },
      anotherDesign: {
        about:
          "true when the person asked to compare full designs, or for another one beside those on file: the new label then starts another full design. For a few ideas or directions to pick from, use idea instead.",
      },
      idea: {
        about:
          "true for an idea: the one screen a person sees first, static, for comparing directions side by side on designer choose. Use it when the person asks to see a few ideas or directions, one call per idea, each with its own label and direction. The picked idea becomes the full design on a later call with its label and no idea, after the layout is decided.",
      },
      audience: {
        about:
          "Who uses the interface and what for, in a sentence, when the project has no filed requirements and no app.",
      },
      screens: {
        about:
          "Each screen to design and what it is for, one per entry, given with audience.",
      },
      formFactors: {
        about:
          'Always the kinds of screen the project is for: web-app, watch-app, phone-app-ios, phone-app-android, or phone-app for both. They are added to those the project has, and saved; to drop one, give { "is": "watch-app", "drop": true }. Ask the person when it is unclear. For a screen none of these fits, such as a menu bar panel, a TV, a kiosk or a folding phone, give its own name and the reply says how to write it.',
      },
    },
  },
});
