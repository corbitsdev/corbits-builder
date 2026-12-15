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
  noConcepts: "There are no designs to choose from yet.",
  download: "Download",
  asked: "Selected design",
  chosen: (concept: string, comments: number) => {
    if (comments === 0) return concept;
    return comments === 1
      ? `${concept}, with 1 comment`
      : `${concept}, with ${String(comments)} comments`;
  },
};

export default defineScreen({
  places: {
    "main-pane": { opensOverProject: true },
    "prompt-box": { size: "sm", reply: "Or request a different design…" },
  },
  input: Input,
  output: Output,
  // The host draws a screen once it is prepared; this one needs nothing past its input.
  prepare: (input) => input,
  describe: {
    says: {
      label: () => "Choose a design",
      chose: (output) => `Chose ${output.concept}`,
    },
    summary:
      "Opens every filed design side by side over the whole page, where the person tries each, picks one and may comment on any. Builder shows them, so the call takes only an optional note. The answer is { concept, option, version, comments }, each comment naming the design it is about. Picking is not approving: the person approves the design they picked on designer review.",
    when: "Several designs or ideas are filed and the person is to pick one.",
    unless:
      "Only one design is filed, which review shows, or the person only asked a question about the designs.",
    fields: {
      note: {
        about:
          "A short line to help the person choose, such as what sets the designs apart or which you recommend. It is shown above the designs, so your reply need not describe them or repeat it. Leave it out when there is nothing to add.",
      },
    },
  },
});
