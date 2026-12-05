/** What the review steps say, in one place so each part of them words a reviewer the same way. */
export const text = {
  package: {
    slideCount: (index: number, total: number) =>
      `Slide ${String(index)} of ${String(total)}`,
    position: (index: number, total: number) =>
      `${String(index)} / ${String(total)}`,
    shownOf: (index: number, total: number) =>
      `${String(index)} of ${String(total)}`,
    slides: "Slides",
    previous: "Previous",
    next: "Next",
    loadingSlides: "Loading slides…",
    slidesUnavailable:
      "The slides could not load. Reload the page to try again.",
    unreadable: "This approval package could not be read.",
  },
  signOff: {
    heading: "The approval packages are ready",
    ready: (name: string) => `${name}'s approval package is ready`,
    pickHeading: "Who should approve this?",
    nameSomeone: "Or add someone else…",
    answered: "Stakeholder approval",
    lead: "Mark what each person said once you hear back.",
    choices: {
      approve: "Approved",
      feedback: "Request changes",
      skip: "No answer",
    },
    decisionLabel: (name: string) => `What ${name} said`,
    // The list's first line on a narrow box, before anything is marked.
    notMarked: "Not marked yet",
    notesField: "What should change",
    download: "Download approval package",
    downloadLabel: (name: string) => `Download approval package for ${name}`,
    slides: "Slides",
    viewDeckLabel: (name: string) => `View slides for ${name}`,
    hideDeckLabel: (name: string) => `Hide slides for ${name}`,
    deckLabel: (name: string) => `Slides for ${name}`,
    describeChanges: "Or tell Builder what to do instead…",
    readingDecks: "Reading slides…",
    noDeck: "No slides are filed.",
    decksFailed: "The slides could not be read.",
    proceed: "Proceed to build",
    sendChanges: "Send changes",
    skip: "Skip",
    skipSignOff: "Skip approval",
    generate: "Generate approval packages",
    start: "Continue to approval",
    skipped: "Skipped approval",
    picked: (names: readonly string[]) => `Picked ${names.join(", ")}`,
    startFailed: "The approval could not be started.",
    recordFailed: "The answers could not be saved.",
    downloadFailed: "The package could not be downloaded.",
    said: (name: string, choice: "approve" | "feedback" | "skip") => {
      if (choice === "approve") return `${name} approved`;
      if (choice === "feedback") return `Changes requested for ${name}`;
      return `No answer from ${name}`;
    },
  },
  round: {
    loading: "Reading reviewers…",
    readFailed: "The reviewers could not be read.",
  },
} as const;
