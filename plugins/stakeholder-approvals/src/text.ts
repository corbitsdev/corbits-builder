export const text = {
  signOff: {
    heading: "The approval packages are ready",
    ready: (name: string) => `${name}'s approval package is ready`,
    pickHeading: "Who should approve this?",
    nameSomeone: "Or add someone else…",
    emptyPlaceholder: "Or name a reviewer in chat…",
    emptyReviewersHint:
      "No saved reviewers yet. Add a reviewer below, or skip approval.",
    addAnother: "Add another reviewer",
    addReviewer: "Add reviewer",
    nameField: "Name",
    namePlaceholder: "Jordan Lee",
    personaField: "Role",
    personaPlaceholder: "CTO, Legal, Finance…",
    emailField: "Email (optional)",
    emailPlaceholder: "jordan@company.com",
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
    decksFailed: "The slides could not be read.",
    proceed: "Proceed to build",
    sendChanges: "Send changes",
    retry: "Retry",
    skip: "Skip",
    skipSignOff: "Skip approval",
    generate: "Generate approval packages",
    start: "Continue to approval",
    skipped: "Skipped approval",
    picked: (names: readonly string[]) => `Picked ${names.join(", ")}`,
    startFailed: "The approval could not be started.",
    downloadFailed: "The package could not be downloaded.",
    said: (name: string, choice: "approve" | "feedback" | "skip") => {
      if (choice === "approve") return `${name} approved`;
      if (choice === "feedback") return `Changes requested for ${name}`;
      return `No answer from ${name}`;
    },
  },
  round: {
    loading: "Reading reviewers…",
  },
} as const;
