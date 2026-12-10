import type { Strength } from "./traits.ts";

/** What the person reads on the aesthetic scorecard, outside the cards' own words in sliders.json. */
export const text = {
  title: "Review your chosen design aesthetic",
  over: "over",
  strength: {
    strongly: "Strongly",
    somewhat: "Somewhat",
  } satisfies Record<Strength, string>,
  sliders: "Sliders",
  goTo: (side: string) => `Go to ${side}`,
  inspiration: "Also",
  inspirationSummary:
    "Things you showed or told me along the way that I'll hold to.",
  sources: {
    inspiration: "From your inspiration",
    said: "You said",
    objected: "You objected",
  },
  commentOn: (title: string) => `Comment on ${title}`,
  pin: (number: number, title: string) =>
    `Comment ${String(number)} on ${title}`,
  comment: "Comment",
  cancel: "Cancel",
  remove: "Delete",
  /** The sample words the cards' pictures draw. */
  pictures: {
    statuses: { okay: "Paid", warn: "Due", late: "Late" },
    specimen: "Aa",
    body: "Body text",
    figure: "42",
    button: "Pay now",
    /** What the person said, as an inspiration card quotes it. */
    quote: (words: string) => `“${words}”`,
  },
};
