import { defineWorkflow, Instruction } from "@corbits-builder/plugin";
import { DocumentKind } from "@corbits-builder/schemas/artifact";
import { type } from "arktype";

export default defineWorkflow({
  input: type({
    "+": "reject",
    audience: "string > 0",
    decisionNeeded: "string > 0",
    kinds: DocumentKind.array().atLeastLength(1),
    tone: "string > 0",
    length: "string > 0",
    instruction: Instruction,
  }),
  describe: {
    summary:
      "Has an agent make a slide deck for one audience from the filed documents in kinds and the chosen design, if any. The person views it in Builder and downloads it as .pptx and .pdf; filing it makes the project's next approval_package.",
    when: "The person wants a deck or approval package for an audience.",
    unless: "The documents it would cover have not been filed yet.",
    fields: {
      audience: {
        about: "Who the deck is for.",
        choices: {
          ceo: "CEO; usually covers problem_brief, approaches, build_plan",
          cto: "CTO; usually covers problem_brief, approaches, build_plan",
          investor:
            "Investor; usually covers problem_brief, approaches, product_requirements",
          client:
            "Client; usually covers problem_brief, product_requirements, build_plan",
          end_user:
            "End user; usually covers problem_brief, product_requirements",
        },
        otherwise: "Or any other audience, in the person's words.",
      },
      decisionNeeded: {
        about: "The decision the person needs from the audience.",
      },
      kinds: {
        about: "The filed documents the deck covers, by kind.",
      },
      tone: { about: "The tone the person wants, such as plain and direct." },
      length: { about: "How long the deck should be, such as 6 slides." },
      instruction: {
        about:
          "What the deck must make the case for, with anything the person said that the documents leave out; the agent sees only the documents and this.",
      },
    },
  },
});
