import { expect, test } from "bun:test";
import { lookLayer, overrideCss } from "@corbits-builder/schemas/theme-tokens";
import { lookTokens, type LookTweaks } from "./mockup-look.ts";

const SERIF = 'ui-serif, Georgia, "Times New Roman", serif';
const GREEN =
  "--primary:#16a34a!important;--primary-foreground:#ffffff!important;--primary-active:color-mix(in srgb,#16a34a 85%,black)!important;--ring:color-mix(in srgb,#16a34a 70%,black)!important";
const PALE_DARK = `--primary:#f5f7fa!important;--primary-foreground:#1a1718!important;--primary-active:color-mix(in srgb,#f5f7fa 85%,black)!important;--ring:color-mix(in srgb,#f5f7fa 70%,black)!important;--radius:0.75rem!important;--font-sans:${SERIF}!important`;
const PALE_LIGHT = `--primary:#f5f7fa!important;--primary-foreground:#1a1718!important;--primary-active:color-mix(in srgb,#f5f7fa 85%,black)!important;--ring:color-mix(in srgb,#f5f7fa 70%,black)!important;--background:#ffffff!important;--radius:0.75rem!important;--font-sans:${SERIF}!important`;

// The sheet is the contract the mockup frame applies, so its exact text is what is pinned.
test.each<[string, LookTweaks, Record<string, string>, string]>([
  ["nothing changed", {}, {}, ""],
  [
    "a dark primary",
    { primary: "#16a34a" },
    {
      primary: "#16a34a",
      "primary-foreground": "#ffffff",
      "primary-active": "color-mix(in srgb,#16a34a 85%,black)",
      ring: "color-mix(in srgb,#16a34a 70%,black)",
    },
    `@media not (prefers-color-scheme:dark){:root:not(.dark){${GREEN}}}:root.light{${GREEN}}.dark{${GREEN}}@media (prefers-color-scheme:dark){:root:not(.light){${GREEN}}}`,
  ],
  [
    "a background alone",
    { background: "#faf7f2" },
    { background: "#faf7f2" },
    "@media not (prefers-color-scheme:dark){:root:not(.dark){--background:#faf7f2!important}}:root.light{--background:#faf7f2!important}",
  ],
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
    `@media not (prefers-color-scheme:dark){:root:not(.dark){${PALE_LIGHT}}}:root.light{${PALE_LIGHT}}.dark{${PALE_DARK}}@media (prefers-color-scheme:dark){:root:not(.light){${PALE_DARK}}}`,
  ],
])("%s sets its tokens and sheet", (_name, tweaks, tokens, sheet) => {
  expect(lookTokens(tweaks)).toEqual(tokens);
  expect(overrideCss(lookLayer(lookTokens(tweaks)))).toBe(sheet);
});
