import { defineDirector, Instruction } from "@corbits-builder/plugin";
import { DesignConcept } from "@corbits-builder/schemas/artifact";
import { FORM_FACTOR } from "@corbits-builder/schemas/form-factor";
import { type } from "arktype";
import plugin from "../../plugin.ts";
import { conceptsAbout } from "../default-looks.ts";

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
    "formFactor?": "string > 0",
    "platform?": "string > 0",
  }),
  describe: {
    says: {
      doing: "Making your design",
      done: "Made your design",
    },
    summary:
      "Has a designer make one design, every screen from phone to desktop width, filed as a design option the person reviews, compares and chooses. With idea, it is one static screen, made in minutes, for picking a direction.",
    when: "The person wants to see how an interface could look, a few ideas or directions to pick from, full designs to compare, or a design changed.",
    unless:
      "They want something already built changed, or to choose fonts or colors themselves on designer design-application.",
    whenSaved: {
      [FORM_FACTOR]:
        "Each design is for one of the form factors in design.form-factor, and has every screen at that form factor's sizes in place of phone to desktop width. When it lists several, one run without formFactor makes a design for each that has none yet; say in instruction what differs between them, such as fewer screens on the watch. Give formFactor to add or change one. Then open one review, which shows them all.",
    },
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
      formFactor: {
        about:
          'Only for something other than a web page in a browser, such as a phone app, watch app or desktop window: before the first design, save the kinds of screen it is for with builder files save --values <json file>, such as {"design.form-factor":[{"is":"phone-app","platform":"ios"}]}. Then give the one this design is for here, such as phone-app, when that value lists several.',
      },
      platform: {
        about:
          "The platform of that form factor, such as android, when design.form-factor lists it for more than one platform.",
        onlyWhenSaved: FORM_FACTOR,
      },
    },
  },
});
