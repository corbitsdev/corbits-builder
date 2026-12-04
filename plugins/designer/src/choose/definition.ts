import { defineScreen } from "@corbits-builder/plugin";
import { Input, Output } from "./schema.ts";

export const text = {
  title: "Choose a design",
  comment: "Comment",
  choose: "Choose this design",
  /** The forward button once a concept is picked. */
  use: (concept: string) => `Use ${concept}`,
  /** The prompt box once a concept is picked: words sent now go with it. */
  addDetails: (concept: string) => `Add details for ${concept}…`,
  noConcepts: "There are no design concepts to choose from yet.",
  asked: "Which design?",
  chosen: (concept: string, comments: number) => {
    if (comments === 0) return concept;
    return comments === 1
      ? `${concept}, with 1 comment`
      : `${concept}, with ${String(comments)} comments`;
  },
};

export default defineScreen({
  places: {
    "main-pane": {},
    "prompt-box": { size: "sm", reply: "Or request a different design…" },
  },
  input: Input,
  output: Output,
  // The host draws a screen once it is prepared; this one needs nothing past its input.
  prepare: (input) => input,
  describe: {
    says: {
      label: () => "Choose a look",
      chose: (output) => `Chose ${output.concept}`,
    },
    summary:
      "Opens the filed design concepts side by side over the whole page, where the person tries each one, picks the one they want and may comment on any of them. Builder shows every filed concept itself; do not pass them. The answer is { concept, version, comments }, and Builder has then filed the chosen concept's option as the design; each comment names the concept it is about.",
    when: "Several design concepts are filed and the person is to pick the one they want.",
    unless:
      "Only one design is filed, which review shows, or the person only asked a question about the designs.",
    fields: {
      note: {
        about:
          "A short line to help the person choose, such as what sets the concepts apart or which you recommend. Leave out when there is nothing to add.",
      },
    },
  },
  approves: (output) => [
    { artifactId: output.option, version: output.version },
  ],
});
