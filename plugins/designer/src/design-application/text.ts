import type { Strength } from "../aesthetic/traits.ts";

export const text = {
  eyebrow: "Look",
  title: "Quick designs",
  intro: "Here are some quick designs that could suit your app.",
  scheme: { label: "Preview color mode", light: "Light", dark: "Dark" },
  addDetails: "Add more details…",
  describe: "Or describe what you have in mind…",
  use: (design: string) => `Use ${design}`,
  guide: "Help me design it",
  custom: (palette: string, pairing: string) =>
    `${palette} colors with ${pairing} fonts`,
  back: "Back",
  steps: {
    sliders: {
      eyebrow: "Let's get started",
      title: "What aesthetic are you going for?",
      intro:
        "Move each slider toward the feel you want. There are no wrong answers—I will design around your choices.",
      feel: "How should it feel?",
      suggestion: "Suggested starting points for your app",
      question: "Do these settings feel right?",
      forward: "Continue",
      placeholder: "Ask a question…",
    },
    scorecard: {
      eyebrow: "Design scorecard",
      forward: "Looks right",
      send: "Send comments",
      sent: "Sent scorecard comments",
      placeholder: "Add more details…",
    },
    color: {
      eyebrow: "Look",
      title: "Pick a color theme",
      intro: "Tap a theme to see it on your app. You can change it later.",
      label: "Colors",
      placeholder: "Add more details…",
    },
    typography: {
      eyebrow: "Look",
      title: "Pick the typography",
      intro:
        "Each one shows a title, a subtitle and a paragraph. Tap one to see it on your app.",
      label: "Fonts",
      placeholder: "Add more details…",
      specimen: {
        title: "Title",
        subtitle: "Subtitle",
        body: "Paragraph text that is easy to read.",
      },
    },
  },
  recommended: "Recommended",
  recommendedBySliders: "Matches your aesthetic sliders.",
  row: { previous: "Show earlier options", next: "Show more options" },
  recommendedFor: {
    palette: (design: string) => `Goes with your fonts in the ${design} look.`,
    pairing: (design: string) => `Goes with your colors in the ${design} look.`,
  },
  sample: {
    title: "Title",
    step: {
      mark: "Look preview",
      links: ["Colors", "Fonts", "Corners"],
      eyebrow: "Preview",
      title: "A taste of this look",
      body: "This preview shows the colors, fonts and corners of this look.",
      primary: "Main button",
      secondary: "Other button",
      link: "A link",
      card: "A card",
      muted: "Quieter text for the details.",
      field: "A text field",
      good: "All good",
      attention: "Needs a look",
      failed: "Failed",
      tiles: ["One", "Two", "Three", "Four"],
    },
  },
  asked: "Visual theme",
  added: "You added",
  // The ideas of an answer that is files alone.
  sharedFiles: "Shared inspiration files.",
  ask: {
    topic: "",
    question: "How would you like to choose the look?",
    options: {
      quick: {
        label: "Use a quick design",
        description: "Start from one of the designs above.",
        picked: (design: string) => `Start from ${design}.`,
      },
      guided: {
        label: "Help me come up with a design",
        description: "Answer a few quick questions to shape your look.",
        chip: "Help me design",
      },
      inspiration: {
        label: "I have some inspiration",
        description:
          "Paste links, drop in screenshots or describe what you like.",
        chip: "Use my inspiration",
        placeholder: "Add more details about your inspiration…",
      },
    },
  },
  // The scorecard cards' own words live in sliders.json.
  scorecardTitle: "Review your chosen design aesthetic",
  over: "over",
  strength: {
    strongly: "Strongly",
    somewhat: "Somewhat",
  } satisfies Record<Strength, string>,
  sliders: "Your choices",
  goTo: (side: string) => `Go to ${side}`,
  inspiration: "Your design inspiration",
  inspirationSummary: "References and notes you shared so far.",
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
  pictures: {
    specimen: "Aa",
    body: "Body text",
    figure: "42",
    button: "Pay now",
    quote: (words: string) => `“${words}”`,
  },
};
