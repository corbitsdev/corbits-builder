import { defineDirector, Instruction } from "@corbits-builder/plugin";
import { FormFactorChoices } from "@corbits-builder/schemas/form-factor";
import { type } from "arktype";
import { STARTER_NAMES, STARTERS } from "../contract.ts";
import { FORM_FACTORS_FIELD } from "../designed.ts";

export default defineDirector({
  input: type({
    "+": "reject",
    instruction: Instruction,
    "formFactors?": FormFactorChoices,
    "starter?": type.enumerated(...STARTER_NAMES),
  }),
  describe: {
    says: { doing: "Building the code", done: "Built the code" },
    summary:
      "Starts the coder on the project's first build. web-app builds read the filed build_plan from .inputs/build-plan.md, while bare or no-starter builds can start from a prompt alone.",
    when: "The project has no code yet. Use web-app once build_plan is filed, or bare or no starter to start directly from a prompt.",
    unless: "The project has code: use coder change.",
    fields: {
      instruction: {
        about:
          "What to build first and anything the person said beyond the documents. The coder sees only this and the documents.",
      },
      formFactors: FORM_FACTORS_FIELD,
      starter: {
        about:
          "The starter for this kind of project, when neither the person nor the build plan names another stack. Without one, the coder starts from an empty folder.",
        choices: Object.fromEntries(
          STARTER_NAMES.map((name) => [name, STARTERS[name].about]),
        ),
      },
    },
  },
});
