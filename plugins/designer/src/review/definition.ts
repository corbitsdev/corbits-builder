import { defineScreen, type Offer } from "@corbits-builder/plugin";
import type { ReviewedDesign } from "@corbits-builder/plugin-ui/screen";
import { Input, Output } from "./schema.ts";

export const text = {
  title: "Review your design",
  intro: "Try the design. Approve it, or tell me what to change.",
  actions: "Design actions",
  download: "Download",
  unsavedChanges: "Unsaved changes",
  noDesign: "There is no design to review yet.",
  approved: "You approved the design",
};

/** Approving the design option the person was shown. */
export const offerOf = ({
  version,
  approval,
}: ReviewedDesign): Offer<typeof Output.infer> => ({
  accept:
    "option" in approval
      ? { output: { decision: "approved", version, option: approval.option } }
      : approval,
});

export default defineScreen({
  shows: "design",
  places: {
    "main-pane": { opensOverProject: true },
    "prompt-box": {
      size: "sm",
      reply: "Tell me what to change, or approve…",
      decision: {
        accept: "Approve",
        offer: ({
          resources: { design },
        }: {
          resources: { design: ReviewedDesign | null };
        }) => (design === null ? undefined : offerOf(design)),
      },
    },
  },
  input: Input,
  output: Output,
  // The host draws a screen once it is prepared; this one needs nothing past its input.
  prepare: (input) => input,
  describe: {
    says: {
      label: () => "Approve the design",
      chose: () => "Approved",
    },
    summary:
      'Opens the newest design option over the whole page, where the person tries it and approves it or says what to change. Builder shows the design, so the call takes only an optional note. An approval answers { decision: "approved" }, and Builder files the option as the design. Words instead are changes to pass to designer mockup.',
    when: "A design option is filed and the person is to try or approve it.",
    unless: "The person only asked a question about the design.",
    fields: {
      note: {
        about:
          "A short line on what to look at in this version, such as what changed since their last words. It is shown above the design, so your reply need not repeat it. Leave it out when there is nothing to point at.",
      },
    },
  },
  approves: (output) => [
    { artifactId: output.option, version: output.version },
  ],
});
