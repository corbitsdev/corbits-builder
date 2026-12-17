import { defineSurface, type Offer } from "@corbits-builder/plugin";
import type { ReviewedDesign } from "@corbits-builder/plugin-ui/screen";
import { Input, Output } from "./schema.ts";

const pct = (fraction: number) => `${String(Math.round(fraction * 100))}%`;

export const text = {
  title: "Review your design",
  intro:
    "Below are all the various screens in the app. Click on any of them to see it enlarged. You can ask questions or request changes before approving.",
  states: (count: number) =>
    count === 1 ? "1 state" : `${String(count)} states`,
  defaultState: "Default",
  enlarged: (screen: string, state: string) => `${screen} — ${state}`,
  actions: "Design actions",
  download: "Download",
  back: "Back to all screens",
  desktop: "Try it on desktop",
  phone: "Try it on a phone",
  noDesign: "There is no design to review yet.",
  commentOn: (route: string) => `Comment on ${route}`,
  pin: (number: number, route: string) =>
    `Comment ${String(number)} on ${route}`,
  comment: "Comment",
  cancel: "Cancel",
  remove: "Remove",
  commentsPlaceholder: "Add to your comments…",
  sendChanges: "Make changes",
  commentLine: (shot: string, x: number, y: number, words: string) =>
    `${shot} (${pct(x)}, ${pct(y)}): ${words}`,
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

export default defineSurface({
  slot: "canvas",
  artifactKind: "design",
  reply: "Tell me what to change, or approve…",
  decision: {
    accept: "Approve",
    offer: ({
      resources: { design },
    }: {
      resources: { design: ReviewedDesign | null };
    }) => (design === null ? undefined : offerOf(design)),
  },
  input: Input,
  output: Output,
  // The host draws a screen once it is prepared; this one needs nothing past its input.
  prepare: (input) => input,
  describe: {
    says: {
      label: () => "Approve the design",
      // Changes pinned to screenshots are drawn by the screen's settled view, on their pictures; the
      // message names them only for the model.
      chose: (output) =>
        output.decision === "approved"
          ? "Approved"
          : output.comments?.comments.length
            ? undefined
            : output.message,
    },
    summary:
      'Opens the newest design option over the whole page, where the person looks over its screens, tries it and approves it or says what to change. Builder shows the design, so the call takes no input. An approval answers { decision: "approved" }, and Builder files the option as the design. Words instead are changes to pass to designer mockup.',
    when: "A design option is filed and the person is to try or approve it.",
    unless: "The person only asked a question about the design.",
    fields: {
      note: {
        about:
          "Leave it out; the review screen does not display it. Say what changed or what to look at in your reply instead.",
      },
    },
  },
  // Changes send the design back to the designer, so only an approval finishes the step.
  settles: (output) => output.decision === "approved",
  approves: (output) =>
    output.decision === "approved" && output.option !== undefined
      ? [{ artifactId: output.option, version: output.version }]
      : [],
});
