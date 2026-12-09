import type { Scheme } from "@corbits-builder/schemas/theme-tokens";
import {
  pairings as designerPairings,
  palettes as designerPalettes,
} from "@plugins/designer/src/design-application/palettes-and-pairings.ts";
import {
  quickDesignById,
  quickDesigns as designerQuickDesigns,
} from "@plugins/designer/src/design-application/quick-designs.ts";
import type { PreviewStyle } from "@plugins/designer/src/design-application/typography.tsx";

// What a quick design's preview needs that no look token carries.
type Typeset = Pick<
  PreviewStyle,
  "fontWeightHeading" | "lineHeightHeading" | "lineHeightBody" | "shadowCard"
>;
type Swatches = readonly [string, string, string, string];

// Night's card leads with its darker nav tone.
const NAV_FIRST = new Set(["night"]);

const TYPESETS: Readonly<Record<string, Typeset>> = {
  "corner-bakery": {
    fontWeightHeading: 600,
    lineHeightHeading: 1.15,
    lineHeightBody: 1.5,
    shadowCard: "0px 1px 2px 0px rgba(80, 55, 30, 0.08)",
  },
  "clean-counter": {
    fontWeightHeading: 600,
    lineHeightHeading: 1.2,
    lineHeightBody: 1.5,
    shadowCard: "0px 1px 2px 0px rgba(20, 40, 60, 0.08)",
  },
  "market-stall": {
    fontWeightHeading: 800,
    lineHeightHeading: 1.25,
    lineHeightBody: 1.55,
    shadowCard: "0px 1px 2px 0px rgba(30, 50, 35, 0.08)",
  },
  "early-shift": {
    fontWeightHeading: 600,
    lineHeightHeading: 1.2,
    lineHeightBody: 1.5,
    shadowCard: "0px 1px 2px 0px rgba(0, 0, 0, 0.2)",
  },
  "berry-tart": {
    fontWeightHeading: 700,
    lineHeightHeading: 1.15,
    lineHeightBody: 1.6,
    shadowCard: "0px 1px 2px 0px rgba(50, 25, 70, 0.08)",
  },
  "flour-and-ink": {
    fontWeightHeading: 700,
    lineHeightHeading: 1.1,
    lineHeightBody: 1.5,
    shadowCard: "0px 1px 2px 0px rgba(0, 0, 0, 0.03)",
  },
};

function token(scheme: Scheme, name: string) {
  const value = scheme[name];
  if (value === undefined)
    throw new Error(`A quick design has no ${name} token`);
  return value;
}

/** A quick design's light look, from the designer's list, as the previews draw it. */
function previewStyle(id: string): PreviewStyle {
  const design = quickDesignById(id);
  const typeset = TYPESETS[id];
  if (design === undefined || typeset === undefined)
    throw new Error(`No quick design ${id}`);
  const { light } = design.look;
  return {
    background: token(light, "background"),
    nav: token(light, "nav"),
    card: token(light, "card"),
    primary: token(light, "primary"),
    primaryForeground: token(light, "primary-foreground"),
    foreground: token(light, "foreground"),
    mutedForeground: token(light, "muted-foreground"),
    border: token(light, "border"),
    success: token(light, "success"),
    successForeground: token(light, "success-foreground"),
    warning: token(light, "warning"),
    warningForeground: token(light, "warning-foreground"),
    fontHeading: token(light, "font-display"),
    fontBody: token(light, "font-sans"),
    radiusSm: token(light, "radius-sm"),
    radiusMd: token(light, "radius"),
    ...typeset,
  };
}

function swatches(id: string, style: PreviewStyle): Swatches {
  if (NAV_FIRST.has(id))
    return [style.nav, style.background, style.primary, style.foreground];
  return [style.background, style.nav, style.primary, style.foreground];
}

/** A palette from the designer's list as a card, with the wording only the stories give it. */
function paletteOption(id: string, description: string) {
  const palette = designerPalettes.find((option) => option.id === id);
  if (palette === undefined) throw new Error(`No palette ${id}`);
  const style = previewStyle(palette.design);
  return {
    id,
    name: palette.name,
    description,
    swatches: swatches(id, style),
    previewStyle: style,
  };
}

/** A pairing from the designer's list as a card, with the wording only the stories give it. */
function pairingOption(id: string, fontsLabel: string) {
  const pairing = designerPairings.find((option) => option.id === id);
  if (pairing === undefined) throw new Error(`No pairing ${id}`);
  const style = previewStyle(pairing.design);
  return {
    id,
    name: pairing.name,
    fontsLabel,
    headingFont: style.fontHeading,
    bodyFont: style.fontBody,
    headingWeight: style.fontWeightHeading,
    headingLineHeight: style.lineHeightHeading,
    bodyLineHeight: style.lineHeightBody,
  };
}

/** The quick designs the design steps' stories offer, read from the designer's token files. */
export const themeStyles = {
  cornerBakery: previewStyle("corner-bakery"),
  cleanCounter: previewStyle("clean-counter"),
  marketStall: previewStyle("market-stall"),
  earlyShift: previewStyle("early-shift"),
  berryTart: previewStyle("berry-tart"),
  flourAndInk: previewStyle("flour-and-ink"),
};

export const quickDesigns = designerQuickDesigns.map(({ id, name }) => ({
  id,
  name,
  theme: previewStyle(id),
}));

// A tuple, so stories can take one palette or pairing by place.
export const palettes = [
  paletteOption("linen", "Warm beige and clay red"),
  paletteOption("harbour", "Cool grays, deep blue"),
  paletteOption("sage", "Soft greens, natural"),
  paletteOption("plum", "Light lilac, rich purple"),
  paletteOption("night", "Dark, low glare"),
] as const;

export const fontPairings = [
  pairingOption("warm-classic", "Fraunces + Inter"),
  pairingOption("clean", "Inter"),
  pairingOption("rounded", "Nunito"),
  pairingOption("editorial", "Playfair + Source Serif"),
  pairingOption("technical", "Space Grotesk + IBM Plex"),
] as const;
