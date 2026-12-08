/** What the person reads on the aesthetic scorecard. */
export const text = {
  title: "Review your chosen design aesthetic",
  over: "over",
  strongly: "Strongly",
  somewhat: "Somewhat",
  goTo: (side: string) => `Go to ${side}`,
  also: "Also",
  alsoSummary: "Things you showed or told me along the way that I'll hold to.",
  sources: {
    inspiration: "From your inspiration",
    said: "You said",
    objected: "You objected",
  },
  updated: "Updated",
  commentOn: (title: string) => `Comment on ${title}`,
  pin: (number: number, title: string) =>
    `Comment ${String(number)} on ${title}`,
  comment: "Comment",
  cancel: "Cancel",
  remove: "Delete",
  asked: "Does this look right?",
  askedAgain: (note: string) => `${note} Does this look right now?`,
  accept: "Looks right",
  reply: "I disagree with…",
  approved: "The look is agreed",
  changes: (count: number) =>
    count === 0
      ? "Asked for changes"
      : count === 1
        ? "Sent 1 comment"
        : `Sent ${String(count)} comments`,
};
