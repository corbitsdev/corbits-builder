import { defineSurface, type Offer } from "@corbits-builder/plugin";
import {
  COMMENT_PLACE,
  commentPlace,
} from "@corbits-builder/plugin-ui/form-factors";
import type { ReviewedDesign } from "@corbits-builder/plugin-ui/screen";
import type { DesignFormFactor } from "@corbits-builder/schemas/artifact";
import { Input, Output } from "./schema.ts";

type ParsedPin = {
  readonly target: string;
  readonly x: number;
  readonly y: number;
  readonly text: string;
  // The form factor it was made on, by the name it had then.
  readonly on?: DesignFormFactor[];
};

type ParsedFeedback = {
  readonly pins: readonly ParsedPin[];
  readonly words: string;
};

const PIN = String.raw`\.shots\/\S+\.png`;
const PIN_SPLIT = new RegExp(
  String.raw`\n(?=${PIN} \(\d+%, \d+%\)(?: on .+?)?: )`,
);
const PIN_LINE = new RegExp(
  String.raw`^(${PIN}) \((\d+)%, (\d+)%\)${COMMENT_PLACE}: ([\s\S]*)$`,
);
const TRAILING_WORDS = /\n\n(?!  )/;

export const text = {
  title: "Review your design",
  intro:
    "Below are all the various screens in the app. Click on any of them to see it enlarged. You can ask questions or request changes before approving.",
  introEach:
    "Your app has screens for each device below. Click on any of them to see it enlarged. You can ask questions or request changes before approving all of them.",
  states: (count: number) =>
    count === 1 ? "1 state" : `${String(count)} states`,
  defaultState: "Default",
  enlarged: (screen: string, state: string) => `${screen}, ${state}`,
  onFormFactor: (name: string, label: string) => `${name} on ${label}`,
  actions: "Design actions",
  download: "Download",
  back: "Back to all screens",
  formFactors: "Form factors",
  desktop: "Try it on desktop",
  phone: "Try it on a phone",
  showAt: (size: string) => `Show at ${size}`,
  openFormFactor: (label: string) => `Open ${label}`,
  noDesign: "There is no design to review yet.",
  approved: "You approved the design",
  commentOn: (route: string) => `Comment on ${route}`,
  pin: (number: number, route: string) =>
    `Comment ${String(number)} on ${route}`,
  comment: "Comment",
  commentTitle: "Leave a comment",
  commentDesktopOnly: "Switch to desktop to comment.",
  commentAt: (size: string) => `Switch to ${size} to comment.`,
  commentHint: "Click anywhere on the design to comment…",
  cancel: "Cancel",
  remove: "Remove",
  commentsPlaceholder: "Add to your comments…",
  sendChanges: "Make changes",
  commentLine: (
    shot: string,
    x: number,
    y: number,
    words: string,
    factor?: DesignFormFactor,
  ) => `${shot} (${pct(x)}, ${pct(y)})${commentPlace(factor)}: ${words}`,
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
    const [, target, rawX, rawY, label, key, rawBody] = match;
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
    pins.push({
      target,
      x,
      y,
      text: body.replace(/\n  /g, "\n").trim(),
      ...(label && key ? { on: [{ key, label, sizes: [] }] } : {}),
    });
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
      // Changes pinned to screenshots are drawn by the screen's settled view on their pictures.
      chose: (output) =>
        output.decision === "approved"
          ? "Approved"
          : parseFeedback(output.message ?? "").pins.length > 0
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
