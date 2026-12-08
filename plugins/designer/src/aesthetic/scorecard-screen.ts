/**
 * The scorecard as a screen for the page: Looks right accepts it, and the person's comments or
 * typed words send it back. It is not registered as an action yet; the design flow will add it
 * as a step.
 */
import { defineScreen, type Offer } from "@corbits-builder/plugin";
import { ScorecardInput, ScorecardOutput, type CardComment } from "./schema.ts";
import { text } from "./text.ts";

/** Looks right accepts with no comments; any comments send it back. */
const offerOf = (
  comments: readonly CardComment[] = [],
): Offer<ScorecardOutput> => ({
  accept: { output: { decision: "approved", comments: [] } },
  sendBack: { decision: "changes", comments: [...comments] },
});

export default defineScreen({
  places: {
    "main-pane": {},
    "prompt-box": {
      size: "sm",
      reply: text.reply,
      decision: {
        accept: text.accept,
        sendBack: {
          note: "message",
          items: "comments",
          one: "comment",
          many: "comments",
        },
        offer: ({ draft }: { draft: Partial<ScorecardOutput> }) =>
          offerOf(draft.comments),
      },
    },
  },
  input: ScorecardInput,
  output: ScorecardOutput,
  prepare: (input) => input,
  describe: {
    says: {
      label: (input) =>
        input.note === undefined ? text.asked : text.askedAgain(input.note),
      chose: (output) =>
        output.decision === "approved"
          ? text.approved
          : text.changes(output.comments.length),
    },
    summary:
      'Shows what the four aesthetic sliders mean for the design, a section of cards per slider, and what Builder took from the person\'s own words. The person comments on any card, then accepts it or sends it back. The answer is { decision: "approved" }, or { decision: "changes", comments, message }, each comment with the card\'s key as target, the title they read as label, and the spot on the card it was placed at.',
    when: "The person has set the aesthetic sliders and should check what they mean.",
    unless: "The person handed the design choices to Builder.",
    fields: {
      positions: {
        about:
          "Where the person left each slider, from 1 (strongly its left side) to 4 (strongly its right side).",
      },
      also: {
        about:
          "Up to four cards from what the person shared, said or objected to, each with a title saying what Builder will do and where it came from. Leave out when there are none.",
      },
      updated: {
        about:
          "The keys of the cards that changed since the person's last comments, each shown as Updated. Leave out on the first round.",
      },
      note: {
        about:
          "What changed since the person's last comments, in one sentence, such as 'I softened the corners.' Leave out on the first round.",
      },
    },
  },
});
