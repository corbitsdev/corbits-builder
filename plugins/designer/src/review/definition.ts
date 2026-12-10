import { defineScreen, type Offer } from "@corbits-builder/plugin";
import type { ReviewedDesign } from "@corbits-builder/plugin-ui/screen";
import { Input, Output, type Comment } from "./schema.ts";

const plural = (count: number) =>
  count === 1 ? "1 comment" : `${String(count)} comments`;
const TAG = "Leave a comment";

export const text = {
  title: "Review your design",
  intro:
    "Below are all the various screens in the app. Click on any of them to see it enlarged. You can ask questions or request changes before approving.",
  states: (count: number) => {
    if (count === 1) return "1 state";
    return `${String(count)} states`;
  },
  enlarged: (screen: string, state: string) => `${screen} · ${state}`,
  back: "Back to all screens",
  tag: TAG,
  tagHint: "Click anywhere to leave a comment.",
  tagFirst: `Tell me what to change, or press ${TAG}.`,
  writeInCard: "Write your comment in the card on the design.",
  addOrApprove: "Add to your comments, or approve…",
  addToComments: "Add to your comments…",
  about: "What changed",
  lastRound: "Your last comments",
  commentOn: (pin: number) => `Comment ${String(pin)}`,
  pin: (pin: number, said: string | undefined) =>
    said === undefined
      ? `Comment ${String(pin)}`
      : `Comment ${String(pin)}: ${said}`,
  noDesign: "There is no design to review yet.",
  asked: "Review the design",
  approved: "You approved the design",
  changes: (count: number) => {
    if (count === 0) return "You requested changes";
    return `You requested changes in ${plural(count)}`;
  },
  added: "You added",
};

/** Approving the design with the comments that have words, or sending them back. */
export const offerOf = (
  { version, approval }: ReviewedDesign,
  drafted: readonly (typeof Comment.infer)[] = [],
): Offer<typeof Output.infer> => {
  const comments = drafted.filter((comment) => comment.text.trim().length > 0);
  return {
    accept:
      "option" in approval
        ? {
            output: {
              decision: "approved",
              version,
              option: approval.option,
              comments,
            },
          }
        : approval,
    sendBack: { decision: "changes", version, comments },
  };
};

export default defineScreen({
  shows: "design",
  places: {
    "main-pane": { opensOverProject: true },
    "prompt-box": {
      size: "sm",
      reply: "Tell me what to change, or approve…",
      decision: {
        accept: "Approve",
        sendBack: {
          note: "message",
          items: "comments",
          one: "comment",
          many: "comments",
        },
        offer: ({
          resources: { design },
          draft,
        }: {
          resources: { design: ReviewedDesign | null };
          draft: Partial<typeof Output.infer>;
        }) => (design === null ? undefined : offerOf(design, draft.comments)),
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
      chose: (output) => {
        if (output.decision === "approved") return "Approved";
        return "Requested changes";
      },
    },
    summary:
      'Opens the design\'s clickable mockup over the whole page, where the person tries it, comments on places in it, and approves the design or asks for changes. Builder shows the newest design itself, the live draft while a designer works; do not pass it. The answer is { decision: "approved" }, and Builder has then filed the approved option as the design. Or it is { decision: "changes", comments, message } for the designer, each comment naming the place it points at.',
    when: "A mockup is filed as a design option and the person is to try it, comment on it or approve it.",
    unless: "The person only asked a question about the design.",
    fields: {
      note: {
        about:
          "A short line telling the person what to look at in this version, such as what changed since their last comments. Leave out when there is nothing to point at.",
      },
    },
  },
  // Comments send the design back to the designer, so only an approval finishes the review step.
  settles: (output) => output.decision === "approved",
  approves: (output) =>
    output.decision === "approved" &&
    output.option !== undefined &&
    output.version !== "draft"
      ? [{ artifactId: output.option, version: output.version }]
      : [],
});
