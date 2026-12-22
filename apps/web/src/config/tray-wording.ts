import { productName } from "./shared.ts";

export const trayWording = {
  tray: {
    label: `${productName} projects`,
    needsYou: "Needs you",
    working: "Working",
    done: "Done",
    // What a click on a project's row does, said on the row.
    act: {
      question: "Answer",
      approval: "Review",
      error: "See error",
      working: "Open",
      done: "Open",
    },
    recommended: "Recommended",
    sending: "Sending…",
    unsent: `That answer was not sent. Open ${productName} to answer.`,
    empty: "Nothing needs you",
    signedOut: `Open ${productName} to sign in.`,
    openBuilder: `Open ${productName}`,
    quit: `Quit ${productName}`,
  },
} as const;
