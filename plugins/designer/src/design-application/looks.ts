import {
  fromTokenFile,
  type Look,
  type ThemeTokenFile,
} from "@corbits-builder/schemas/theme-tokens";
import { guidedChoicesOf, openingOn, type Draft } from "./guided.ts";
import {
  composeSet,
  pairingById,
  pairings,
  paletteById,
  palettes,
  swatchesOf,
  typefacesOf,
  type Pairing,
} from "./palettes-and-pairings.ts";
import { CLEARED, isPicked } from "./schema.ts";

export const paletteOptions = palettes.map((palette) => ({
  id: palette.id,
  name: palette.name,
  description: palette.description,
  swatches: swatchesOf(palette),
}));

export const pairingOptions = pairings.map((pairing) => {
  const { heading, body, names } = typefacesOf(pairing);
  return {
    id: pairing.id,
    name: pairing.name,
    fontsLabel: names.join(" + "),
    headingFont: heading,
    bodyFont: body,
    headingWeight: pairing.headingWeight,
  };
});

// The preview shows the first pairing until one is picked.
function pairingOf(draft: Draft): Pairing {
  if (isPicked(draft.pairing)) return pairingById(draft.pairing);
  const [first] = pairings;
  if (first === undefined) throw new Error("There are no pairings");
  return first;
}

function tokensOf(draft: Draft, palette: string): ThemeTokenFile {
  const { sliders, cards } = guidedChoicesOf(draft);
  return composeSet(paletteById(palette), pairingOf(draft), sliders, cards);
}

export function lookOf(draft: Draft): Look | undefined {
  if (!isPicked(draft.palette)) return undefined;
  return fromTokenFile(tokensOf(draft, draft.palette));
}

/**
 * The look the scorecard's cards draw, with what the next steps would open on. The lettering card
 * names what its slider asks for, so the fonts are that slider's even after the person picked some.
 */
export function scorecardTokens(draft: Draft): ThemeTokenFile {
  const unpaired = { ...draft, pairing: CLEARED };
  const colored = { ...unpaired, ...openingOn(unpaired, "color") };
  const opened = { ...colored, ...openingOn(colored, "typography") };
  return tokensOf(opened, opened.palette ?? "");
}

export const scorecardLook = (draft: Draft): Look =>
  fromTokenFile(scorecardTokens(draft));

export function homeOf(draft: Draft): "light" | "dark" | undefined {
  if (!isPicked(draft.palette)) return undefined;
  return paletteById(draft.palette).home;
}
