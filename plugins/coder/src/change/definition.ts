import { defineDirector, Instruction } from "@corbits-builder/plugin";
import { FormFactorChoices } from "@corbits-builder/schemas/form-factor";
import { type } from "arktype";
import { FORM_FACTORS_FIELD } from "../designed.ts";

const ChangeInput = type({
  "+": "reject",
  instruction: Instruction,
  "formFactors?": FormFactorChoices,
});

export default defineDirector({
  input: ChangeInput,
  describe: {
    says: { doing: "Changing the code", done: "Changed the code" },
    summary:
      "Starts a coder on a change to the project's code, built here or imported, from the code as last saved. It starts at once, with no documents to file.",
    when: "The person wants the project's code changed: a fix, an addition or a correction.",
    unless:
      "The project has no code yet: use coder build. When the person wants to compare looks first, use designer mockup.",
    fields: {
      instruction: {
        about:
          "What to change, where, and everything the person said that bears on it. The coder sees only this, the code and the filed documents.",
      },
      formFactors: FORM_FACTORS_FIELD,
    },
  },
});
