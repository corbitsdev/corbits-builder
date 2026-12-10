import {
  fromTokenFile,
  type Scheme,
} from "@corbits-builder/schemas/theme-tokens";
import { slidersOf } from "@plugins/designer/src/design-application/guided.ts";
import { paletteOptions } from "@plugins/designer/src/design-application/looks.ts";
import {
  composeSet,
  pairings as designerPairings,
  palettes as designerPalettes,
  typefacesOf,
} from "@plugins/designer/src/design-application/palettes-and-pairings.ts";
import {
  quickDesignById,
  quickDesigns as designerQuickDesigns,
  type QuickDesign,
} from "@plugins/designer/src/design-application/quick-designs.ts";
import type { PreviewStyle } from "@plugins/designer/src/design-application/typography.tsx";

// A composed set's preview, as the color step draws it, carries no card shadow.
const NO_SHADOW = "none";

export const quickDesigns = designerQuickDesigns.map((design) => ({
  id: design.id,
  name: design.name,
  theme: previewStyle(homeScheme(design)),
}));

// A tuple, so stories can take one palette or pairing by place.
export const palettes = [
  paletteOption("quiet"),
  paletteOption("pastel"),
  paletteOption("glass"),
  paletteOption("editorial"),
  paletteOption("color-field"),
  paletteOption("console"),
] as const;

export const fontPairings = [
  pairingOption("quiet"),
  pairingOption("pastel"),
  pairingOption("glass"),
  pairingOption("editorial"),
  pairingOption("color-field"),
  pairingOption("console"),
] as const;

function token(scheme: Scheme, name: string) {
  const value = scheme[name];
  if (value === undefined) throw new Error(`A look has no ${name} token`);
  return value;
}

function numberOf(scheme: Scheme, name: string) {
  const value = scheme[name];
  if (value === undefined) return undefined;
  return Number(value);
}

function previewStyle(scheme: Scheme): PreviewStyle {
  return {
    background: token(scheme, "background"),
    nav: token(scheme, "nav"),
    card: token(scheme, "card"),
    primary: token(scheme, "primary"),
    primaryForeground: token(scheme, "primary-foreground"),
    foreground: token(scheme, "foreground"),
    mutedForeground: token(scheme, "muted-foreground"),
    border: token(scheme, "border"),
    success: token(scheme, "success"),
    successForeground: token(scheme, "success-foreground"),
    warning: token(scheme, "warning"),
    warningForeground: token(scheme, "warning-foreground"),
    fontHeading: token(scheme, "font-display"),
    fontBody: token(scheme, "font-sans"),
    radiusSm: token(scheme, "radius-sm"),
    radiusMd: token(scheme, "radius"),
    fontWeightHeading: Number(token(scheme, "font-weight-heading")),
    lineHeightHeading: numberOf(scheme, "line-height-heading"),
    lineHeightBody: numberOf(scheme, "line-height-body"),
    shadowCard: scheme["shadow-card"] ?? NO_SHADOW,
  };
}

function paletteOption(id: string) {
  const option = paletteOptions.find((palette) => palette.id === id);
  const palette = designerPalettes.find((candidate) => candidate.id === id);
  const [pairing] = designerPairings;
  if (option === undefined || palette === undefined || pairing === undefined)
    throw new Error(`No palette ${id}`);
  const look = fromTokenFile(
    composeSet(palette, pairing, slidersOf({}).values),
  );
  return { ...option, previewStyle: previewStyle(look.light) };
}

function pairingOption(id: string) {
  const pairing = designerPairings.find((option) => option.id === id);
  if (pairing === undefined) throw new Error(`No pairing ${id}`);
  const { heading, body, names } = typefacesOf(pairing);
  const fontsLabel = names.join(" + ");
  return {
    id,
    name: pairing.name,
    fontsLabel,
    headingFont: heading,
    bodyFont: body,
    headingWeight: pairing.headingWeight,
  };
}

// A quick design's card shows the scheme it is made to be seen in first, as the real card does.
function homeScheme({ look, home }: QuickDesign): Scheme {
  if (home === undefined) return look.light;
  return look[home];
}

export function quickDesignStyle(id: string): PreviewStyle {
  const design = quickDesignById(id);
  if (design === undefined) throw new Error(`No quick design ${id}`);
  return previewStyle(homeScheme(design));
}
