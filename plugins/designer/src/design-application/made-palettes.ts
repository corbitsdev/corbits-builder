import { type } from "arktype";
import quietTokens from "../../assets/tokens/quiet.tokens.json";
import {
  quickDesign,
  quickDesigns,
  type QuickDesign,
} from "./quick-designs.ts";

const Hex = type(/^#[0-9a-f]{6}$/i);

const MadePalette = type({
  "+": "reject",
  name: "string > 0",
  why: "string > 0",
  page: Hex,
  card: Hex,
  text: Hex,
  main: Hex,
  highlight: Hex,
}).narrow(
  ({ page, card, text }, ctx) =>
    (contrast(text, page) >= 4.5 && contrast(text, card) >= 4.5) ||
    ctx.reject({
      path: ["text"],
      expected: "a color that is easy to read on both page and card",
    }),
);
type MadePalette = typeof MadePalette.infer;

/** The two palettes the agent made for this app. */
export const MadePalettes = MadePalette.array().exactlyLength(2);
export type MadePalettes = typeof MadePalettes.infer;

/** No built-in design has a colon in its id, so a palette never takes the place of one. */
export const MADE = "app:";

const channels = (hex: string) =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);

const token = (hex: string) => ({
  $value: { colorSpace: "srgb", components: channels(hex), hex },
});

function mix(hex: string, into: string, share: number): string {
  const other = channels(into);
  const mixed = channels(hex).map((channel, at) =>
    Math.round((channel + ((other[at] ?? 0) - channel) * share) * 255)
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${mixed.join("")}`;
}

// WCAG relative luminance and contrast.
function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = channels(hex).map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(one: string, other: string): number {
  const [dark = 0, light = 0] = [luminance(one), luminance(other)].sort(
    (a, b) => a - b,
  );
  return (light + 0.05) / (dark + 0.05);
}

// Black and white read equally well on 0.18.
const isDark = (hex: string) => luminance(hex) < 0.18;

const button = (main: string) => ({
  primary: token(main),
  "primary-foreground": token(isDark(main) ? "#ffffff" : "#000000"),
});

/** The Quiet design in the palette's colors. */
function designFrom(palette: MadePalette): QuickDesign {
  const { name, why, page, card, text, main, highlight } = palette;
  const home = isDark(page) ? "dark" : "light";
  const other = home === "dark" ? "light" : "dark";
  const { color } = quietTokens;
  // A navy button does not show on Quiet's black page, nor a yellow one on its white page.
  const shown = (hex: string) =>
    isDark(hex) === (other === "dark")
      ? mix(hex, other === "dark" ? "#ffffff" : "#000000", 0.45)
      : hex;
  return quickDesign(`${MADE}${name}`, name, {
    ...quietTokens,
    $description: why,
    $extensions: {
      "dev.corbits.builder": {
        home,
        layout: {
          navigation: "On the page color",
          color: why,
          surfaces: "Outlined cards; --chart is the second color, for accents",
          density: "Regular",
        },
      },
    },
    color: {
      ...color,
      [home]: {
        ...color[home],
        background: token(page),
        nav: token(page),
        card: token(card),
        border: token(mix(text, page, 0.88)),
        foreground: token(text),
        "muted-foreground": token(mix(text, page, 0.2)),
        ...button(main),
        chart: token(highlight),
      },
      [other]: {
        ...color[other],
        ...button(shown(main)),
        chart: token(shown(highlight)),
      },
    },
  });
}

// Every render looks designs up, and a design takes milliseconds to build.
const built = new WeakMap<MadePalette, QuickDesign>();

export function designOf(palette: MadePalette): QuickDesign {
  const design = built.get(palette) ?? designFrom(palette);
  built.set(palette, design);
  return design;
}

/** Every design on offer, the ones made for this app first. */
export const designsWith = (
  made: MadePalettes = [],
): readonly QuickDesign[] => [...made.map(designOf), ...quickDesigns];

export const designById = (id: string, made?: MadePalettes) =>
  designsWith(made).find((design) => design.id === id);
