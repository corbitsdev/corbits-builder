import { expect, test } from "bun:test";
import { lookTokens, type LookTweaks } from "./mockup-look.ts";

const SERIF = 'ui-serif, Georgia, "Times New Roman", serif';

test.each<[string, LookTweaks, Record<string, string>]>([
  ["nothing changed", {}, {}],
  [
    "a dark primary",
    { primary: "#16a34a" },
    {
      primary: "#16a34a",
      "primary-foreground": "#ffffff",
      "primary-active": "color-mix(in srgb,#16a34a 85%,black)",
      ring: "color-mix(in srgb,#16a34a 70%,black)",
    },
  ],
  ["a background alone", { background: "#faf7f2" }, { background: "#faf7f2" }],
  [
    "every tweak, with a pale primary",
    { primary: "#f5f7fa", background: "#ffffff", radius: 0.75, font: SERIF },
    {
      primary: "#f5f7fa",
      "primary-foreground": "#1a1718",
      "primary-active": "color-mix(in srgb,#f5f7fa 85%,black)",
      ring: "color-mix(in srgb,#f5f7fa 70%,black)",
      background: "#ffffff",
      radius: "0.75rem",
      "font-sans": SERIF,
    },
  ],
])("%s maps to its custom properties", (_name, tweaks, tokens) => {
  expect(lookTokens(tweaks)).toEqual(tokens);
});
