import type { Scheme } from "@corbits-builder/schemas/theme-tokens";
import type { SliderValues } from "../../aesthetic/schema.ts";
import { lookAt, stopOf, type LookOf } from "./compose-tokens.ts";
import { quickDesigns, type QuickDesign } from "./quick-designs.ts";
import {
  palettes,
  pairings,
  paletteCss,
  pairingCss,
} from "./palettes-and-pairings.ts";

export type Element = "palette" | "pairing";

export type Picks = {
  readonly [Key in Element]?: string | undefined;
} & {
  readonly sliders?: SliderValues | undefined;
};

export type Recommended = {
  readonly design: QuickDesign;
  readonly id: string;
  readonly source: "design" | "sliders";
};

const OTHER: Readonly<Record<Element, Element>> = {
  palette: "pairing",
  pairing: "palette",
};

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
