import type { Axis } from "@plugins/designer/src/aesthetic/schema.ts";

/** Four sliders with the words the scorecard doc proposes for every stop. */
export const axes: Axis[] = [
  {
    id: "friendly-authority",
    label: "Friendly or Authority",
    left: "Friendly",
    right: "Authority",
    captions: [
      "Very rounded corners, a warm background and soft shadows",
      "Rounded corners, a slightly warm background and light shadows",
      "Crisp corners, a neutral background and thin borders",
      "Sharp corners, a cool background and firm borders",
    ],
    start: 1,
  },
  {
    id: "playful-serious",
    label: "Playful or Serious",
    left: "Playful",
    right: "Serious",
    captions: [
      "Plenty of accent colour, lively motion and illustration",
      "A bright accent here and there, light touches of illustration",
      "A hint of accent, quick motion and plain icons",
      "Grey surfaces, almost no motion and text only",
    ],
    start: 2,
  },
  {
    id: "classic-modern",
    label: "Classic or Modern",
    left: "Classic",
    right: "Modern",
    captions: [
      "Serif type, ruled lines and a traditional layout",
      "Serif headings with familiar, tidy layouts",
      "Clean sans type and a card grid",
      "Geometric type, heavy headings and a bold layout",
    ],
    start: 2,
  },
  {
    id: "everyday-specialist",
    label: "Everyday or Specialist",
    left: "Everyday",
    right: "Specialist",
    captions: [
      "Large text, big buttons and everyday words",
      "Plain language and clear buttons, with some refinement",
      "Compact text and buttons, with trade terms",
      "Small text, quiet buttons and specialist terms",
    ],
    start: 2,
  },
];
