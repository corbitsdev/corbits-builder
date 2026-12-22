import { defineSurface, type Offer } from "@corbits-builder/plugin";
import type { ReviewedDesign } from "@corbits-builder/plugin-ui/screen";
import { FORM_FACTOR } from "@corbits-builder/schemas/form-factor";
import {
  designsToReview,
  oneDesign,
  outsideReview,
  shownDesigns,
  type ReviewResources,
} from "./covers.ts";
import { approvedIn, Input, Output } from "./schema.ts";

type ParsedPin = {
  readonly target: string;
  readonly x: number;
  readonly y: number;
  readonly text: string;
};

type ParsedFeedback = {
  readonly pins: readonly ParsedPin[];
  readonly words: string;
};

const PIN_SPLIT = /\n(?=\.shots\/\S+\.png \(\d+%, \d+%\): )/;
const PIN_LINE = /^(\.shots\/\S+\.png) \((\d+)%, (\d+)%\): ([\s\S]*)$/;
const TRAILING_WORDS = /\n\n(?!  )/;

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
  trySize: (name: string) =>
    name === "desktop"
      ? "Try it on desktop"
      : name === "phone"
        ? "Try it on a phone"
        : `Try it at ${name} size`,
  approveOne: "Approve this one",
  approveOneNamed: (name: string) => `Approve the ${name} design`,
  approvedSome: (names: readonly string[]) => `Approved: ${names.join(", ")}`,
  open: "Open the design",
  noDesign: "There is no design to review yet.",
  approved: "You approved the design",
  commentOn: (route: string) => `Comment on ${route}`,
  pin: (number: number, route: string) =>
    `Comment ${String(number)} on ${route}`,
  comment: "Comment",
  commentTitle: "Leave a comment",
  commentOnlyAt: (size: string) => `Switch to ${size} to comment.`,
  commentHint: "Click anywhere on the design to comment…",
  cancel: "Cancel",
  remove: "Remove",
  commentsPlaceholder: "Add to your comments…",
  sendChanges: "Make changes",
  commentLine: (shot: string, x: number, y: number, words: string) =>
    `${shot} (${pct(x)}, ${pct(y)}): ${words}`,
};

function pct(fraction: number) {
  return `${String(Math.round(fraction * 100))}%`;
}

/**
 * Splits a review change message back into pinned comments and any trailing words.
 * Matches `feedbackMessage` so both new and saved cards draw thumbnails without adding pin data
 * to the answer payload.
 */
export function parseFeedback(message: string): ParsedFeedback {
  const parts = message.split(PIN_SPLIT);
  const pins: ParsedPin[] = [];
  let words = "";
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    const match = part === undefined ? null : PIN_LINE.exec(part);
    if (match === null) return { pins: [], words: message };
    const [, target, rawX, rawY, rawBody] = match;
    if (
      target === undefined ||
      rawX === undefined ||
      rawY === undefined ||
      rawBody === undefined
    )
      return { pins: [], words: message };
    const x = Number(rawX);
    const y = Number(rawY);
    if (x > 100 || y > 100) return { pins: [], words: message };
    let body = rawBody;
    if (index === parts.length - 1) {
      const cut = TRAILING_WORDS.exec(body);
      if (cut !== null) {
        words = body.slice(cut.index + 2).trim();
        body = body.slice(0, cut.index);
      }
    }
    pins.push({ target, x, y, text: body.replace(/\n  /g, "\n").trim() });
  }
  return { pins, words };
}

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
    // Approving a review of several designs approves each one it shows.
    offer: ({
      input,
      resources,
    }: {
      input: typeof Input.infer;
      resources: ReviewResources;
    }): Offer<Output> | undefined => {
      const shown = shownDesigns(input, resources.designs);
      if (shown.length > 1)
        return {
          accept: {
            output: {
              decision: "approved",
              options: shown.map(({ option, version }) => ({
                option,
                version,
              })),
            },
          },
        };
      const design = oneDesign(input, resources);
      return design === null ? undefined : offerOf(design);
    },
  },
  input: Input,
  output: Output,
  // The host draws a screen once it is prepared; this one needs nothing past its input.
  prepare: (input) => input,
  opens: (input, { values, artifacts }) => {
    const covered = designsToReview(input, values[FORM_FACTOR], artifacts);
    return "problem" in covered
      ? { refused: covered.problem }
      : { input: { ...input, ...covered } };
  },
  refuses: outsideReview,
  describe: {
    says: {
      label: () => "Approve the design",
      // Changes pinned to screenshots are drawn by the screen's settled view on their pictures.
      chose: (output) =>
        output.decision === "approved"
          ? "Approved"
          : output.changes !== undefined ||
              parseFeedback(output.message ?? "").pins.length > 0
            ? undefined
            : output.message,
    },
    summary:
      'Opens the newest design option over the whole page, where the person looks over its screens, tries it and approves it or says what to change. Builder shows the design, so the call takes no input. An approval answers { decision: "approved" }, and Builder files the option as the design. Words instead are changes to pass to designer mockup.',
    when: "A design option is filed and the person is to try or approve it.",
    unless: "The person only asked a question about the design.",
    whenSaved: {
      [FORM_FACTOR]:
        "When the project has several form factors, it shows every design that waits for approval, and the person approves them all, or approves some and says in changes what to change in each of the others.",
    },
    fields: {
      note: {
        about:
          "Leave it out; the review screen does not display it. Say what changed or what to look at in your reply instead.",
      },
      formFactor: {
        about:
          "One form factor, such as watch-app, to review its design alone when the project has several.",
        onlyWhenSaved: FORM_FACTOR,
      },
      platform: {
        about:
          "The platform of that form factor, such as android, when the project has it for more than one platform.",
        onlyWhenSaved: FORM_FACTOR,
      },
      designs: {
        about: "Leave it out: Builder lists the designs the review covers.",
        onlyWhenSaved: FORM_FACTOR,
      },
    },
  },
  // Changes send the design back to the designer, so only an approval finishes the step.
  settles: (output) => output.decision === "approved",
  approves: (output) =>
    approvedIn(output).map(({ option, version }) => ({
      artifactId: option,
      version,
    })),
});
