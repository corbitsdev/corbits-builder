import type { Strength } from "./traits.ts";

/** What the person reads on the look scorecard, outside the cards' own words in sliders.json. */
export const text = {
  title: "Your look so far",
  over: "over",
  strength: {
    strongly: "Strongly",
    somewhat: "Somewhat",
  } satisfies Record<Strength, string>,
  sliders: "Your choices",
  goTo: (side: string) => `Go to ${side}`,
  also: "Also",
  alsoSummary: "Things you showed or told me that I'll keep in mind.",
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
  remove: "Remove",
  /** The sample words the cards' pictures draw. */
  pictures: {
    statuses: { okay: "Paid", warn: "Due", late: "Late" },
    specimen: "Aa",
    body: "Body text",
    figure: "42",
    button: "Pay now",
    /** What the person said, as an Also card quotes it. */
    quote: (words: string) => `“${words}”`,
  },
};
