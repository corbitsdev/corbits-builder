import { type } from "arktype";
import {
  designNotesOf,
  fromTokenFile,
  ThemeTokenFile,
  type Look,
  type Scheme,
} from "@corbits-builder/schemas/theme-tokens";
import type { SliderValues } from "../aesthetic/schema.ts";
import {
  lookAt,
  stopOf,
  type LookOf,
  type Pairing,
  type Palette,
} from "./compose-tokens.ts";
import {
  designOf,
  designsWith,
  MADE,
  type MadePalettes,
} from "./made-palettes.ts";
import { quickDesigns, type QuickDesign } from "./quick-designs.ts";

export { composeSet, type Pairing, type Palette } from "./compose-tokens.ts";

const Families = type({ $value: "string | string[]" });
const PairingFamilies = type({
  font: { family: { heading: Families, body: Families } },
});
const SWATCH_ORDER = [
  "background",
  "nav",
  "card",
  "primary",
  "muted-foreground",
  "success-foreground",
  "warning-foreground",
  "foreground",
] as const;

type Typefaces = {
  readonly heading: string;
  readonly body: string;
  readonly names: readonly string[];
};

export type Swatches = readonly [string, string, string, string];

export type Element = "palette" | "pairing";

export type Picks = {
  readonly [Key in Element]?: string | undefined;
} & {
  readonly sliders?: SliderValues | undefined;
  readonly palettes?: MadePalettes | undefined;
};

export type Recommended = {
  readonly design: QuickDesign;
  readonly id: string;
  readonly source: "design" | "sliders" | "app";
};

const OTHER: Readonly<Record<Element, Element>> = {
  palette: "pairing",
  pairing: "palette",
};

export const palettes: readonly Palette[] = quickDesigns.map(paletteOf);

export const pairings: readonly Pairing[] = quickDesigns.map(pairingOf);

// The colors every palette sets. What a design sets beyond them is what tells it apart.
const CORE_COLORS = new Set(
  palettes
    .flatMap((palette) => Object.keys(paletteCss(palette)))
    .filter((name) =>
      palettes.every((palette) => paletteCss(palette)[name] !== undefined),
    ),
);

function paletteOf({ id, name, tokens }: QuickDesign): Palette {
  const file = ThemeTokenFile.assert(tokens);
  const notes = designNotesOf(file);
  if (file.color === undefined || notes === undefined)
    throw new Error(`The ${name} design has no colors or no notes`);
  const surfaces: Palette["surfaces"] = {};
  if (file.shadow !== undefined) surfaces.shadow = file.shadow;
  if (file.material !== undefined) surfaces.material = file.material;
  // A page the person asked to be dark also opens dark once it is designed.
  if (id.startsWith(MADE) && file.$extensions !== undefined)
    surfaces.$extensions = file.$extensions;
  const palette: Palette = {
    id,
    name,
    colors: file.color,
    surfaces,
    description: notes.layout.color,
    home: notes.home,
  };
  if (file.radius !== undefined) return { ...palette, radius: file.radius };
  return palette;
}

function pairingOf({ id, name, tokens, look }: QuickDesign): Pairing {
  const { font } = ThemeTokenFile.assert(tokens);
  const weight = look.light["font-weight-heading"];
  if (font === undefined || weight === undefined)
    throw new Error(`The ${name} design has no fonts or no heading weight`);
  return { id, name, fonts: font, headingWeight: Number(weight) };
}

function paletteLook({ name, colors }: Palette): Look {
  return fromTokenFile({ $description: name, color: colors });
}

function paletteCss(palette: Palette): Scheme {
  return paletteLook(palette).light;
}

function pairingCss({ name, fonts }: Pairing): Scheme {
  return fromTokenFile({ $description: name, font: fonts }).light;
}

function valueOf(css: Scheme, token: string): string {
  const value = css[token];
  if (value === undefined) throw new Error(`No ${token} token`);
  return value;
}

function firstFamily({ $value }: typeof Families.infer): string {
  const [first] = [$value].flat();
  if (first === undefined) throw new Error("A font token names no family");
  return first;
}

export function swatchesOf(palette: Palette): Swatches {
  const css = paletteLook(palette)[palette.home];
  const extras = Object.keys(css).filter((name) => !CORE_COLORS.has(name));
  const candidates = [
    "background",
    "nav",
    "primary",
    ...extras,
    ...SWATCH_ORDER,
  ];
  const picked: string[] = [];
  for (const name of candidates) {
    const value = css[name];
    if (value === undefined || picked.includes(value)) continue;
    picked.push(value);
    if (picked.length === 4) break;
  }
  while (picked.length < 4) picked.push(valueOf(css, "foreground"));
  const [a, b, c, d] = picked;
  if (a === undefined || b === undefined || c === undefined || d === undefined)
    throw new Error(`The ${palette.name} palette has fewer than four colors`);
  return [a, b, c, d];
}

export function typefacesOf(pairing: Pairing): Typefaces {
  const css = pairingCss(pairing);
  const { family } = PairingFamilies.assert({ font: pairing.fonts }).font;
  const names = new Set([
    firstFamily(family.heading),
    firstFamily(family.body),
  ]);
  return {
    heading: valueOf(css, "font-display"),
    body: valueOf(css, "font-sans"),
    names: [...names],
  };
}

/** Every palette on offer, the ones made for this app first. */
export const palettesWith = (made: MadePalettes = []): readonly Palette[] => [
  ...made.map((palette) => paletteOf(designOf(palette))),
  ...palettes,
];

export function paletteById(id: string, made?: MadePalettes): Palette {
  const found = palettesWith(made).find((palette) => palette.id === id);
  if (found === undefined) throw new Error(`No palette ${id}`);
  return found;
}

export function pairingById(id: string): Pairing {
  const found = pairings.find((pairing) => pairing.id === id);
  if (found === undefined) throw new Error(`No pairing ${id}`);
  return found;
}

function fits(css: Scheme, design: QuickDesign): boolean {
  return Object.entries(css).every(
    ([name, value]) => design.look.light[name] === value,
  );
}

function pickedCss(element: Element, { palette, pairing }: Picks) {
  if (element === "palette") {
    const picked = palettes.find(({ id }) => id === palette);
    if (picked === undefined) return undefined;
    return paletteCss(picked);
  }
  const picked = pairings.find(({ id }) => id === pairing);
  if (picked === undefined) return undefined;
  return pairingCss(picked);
}

function optionOf(element: Element, design: QuickDesign) {
  if (element === "palette")
    return palettes.find((option) => fits(paletteCss(option), design));
  return pairings.find((option) => fits(pairingCss(option), design));
}

function isSerifFont(cssValue: string): boolean {
  return (
    /(^|[,\s])serif\b/i.test(cssValue) && !/\bsans-serif\b/i.test(cssValue)
  );
}

function pairingMatchesHeading(
  design: QuickDesign,
  heading: LookOf<"typeface">["heading"],
): boolean {
  const display = design.look.light["font-display"] ?? "";
  const serif = isSerifFont(display);
  if (heading === "serif") return serif;
  return !serif;
}

function sliderPairingId(heading: LookOf<"typeface">["heading"]): string {
  if (heading === "serif") return "editorial";
  if (heading === "geometric") return "color-field";
  return "quiet";
}

function sliderPaletteId(values: SliderValues): string {
  if (values["young-mature"] >= 3) return "editorial";
  if (values["friendly-authority"] === 4 && values["playful-serious"] >= 3)
    return "console";
  if (values["playful-serious"] === 1) {
    if (values["young-mature"] === 1) return "color-field";
    return "pastel";
  }
  if (values["friendly-authority"] <= 2) {
    if (values["young-mature"] === 1) return "glass";
    return "pastel";
  }
  return "quiet";
}

function designRecommendation(
  element: Element,
  id: string,
  source: Recommended["source"],
  own: Scheme | undefined,
): Recommended | undefined {
  const design = quickDesigns.find((candidate) => candidate.id === id);
  if (design === undefined) return undefined;
  if (source !== "sliders" && own !== undefined && !fits(own, design))
    return undefined;
  const option = optionOf(element, design);
  if (option === undefined) return undefined;
  return { design, id: option.id, source };
}

// A step recommends from the other step's pick when they agree, and respects aesthetic sliders
// when present so a Modern slider never recommends a serif pairing and first-visit color steps
// still recommend a fitting palette.
export function recommendedOn(
  element: Element,
  picks: Picks,
): Recommended | undefined {
  const [first] = designsWith(picks.palettes);
  if (
    element === "palette" &&
    picks.palettes !== undefined &&
    first !== undefined
  )
    return { design: first, id: first.id, source: "app" };
  const other = pickedCss(OTHER[element], picks);
  const own = pickedCss(element, picks);
  if (element === "pairing" && picks.sliders !== undefined) {
    const { heading } = lookAt("typeface", stopOf(picks.sliders, "typeface"));
    if (other !== undefined) {
      const fitting = quickDesigns.filter(
        (design) =>
          fits(other, design) &&
          pairingMatchesHeading(design, heading) &&
          (own === undefined || fits(own, design)),
      );
      const [design] = fitting;
      if (design !== undefined && fitting.length === 1) {
        const option = optionOf(element, design);
        if (option !== undefined)
          return { design, id: option.id, source: "design" };
      }
    }
    return designRecommendation(
      element,
      sliderPairingId(heading),
      "sliders",
      own,
    );
  }
  if (
    element === "palette" &&
    other === undefined &&
    picks.sliders !== undefined
  ) {
    return designRecommendation(
      element,
      sliderPaletteId(picks.sliders),
      "sliders",
      own,
    );
  }
  if (other === undefined) return undefined;
  const fitting = quickDesigns.filter(
    (design) => fits(other, design) && (own === undefined || fits(own, design)),
  );
  const [design] = fitting;
  if (design === undefined || fitting.length > 1) return undefined;
  const option = optionOf(element, design);
  if (option === undefined) return undefined;
  return { design, id: option.id, source: "design" };
}
