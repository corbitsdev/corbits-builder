import {
  fromTokenFile,
  type Look,
} from "@corbits-builder/schemas/theme-tokens";
import { guidedSlidersOf, type Draft } from "./guided.ts";
import type { MadePalettes } from "./made-palettes.ts";
import {
  composeSet,
  pairingById,
  pairings,
  paletteById,
  palettesWith,
  swatchesOf,
  typefacesOf,
  type Pairing,
} from "./palettes-and-pairings.ts";
import { isPicked } from "./schema.ts";

export const paletteOptions = (made?: MadePalettes) =>
  palettesWith(made).map((palette) => ({
    id: palette.id,
    label: palette.name,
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

export function lookOf(draft: Draft): Look | undefined {
  if (!isPicked(draft.palette)) return undefined;
  return fromTokenFile(
    composeSet(
      paletteById(draft.palette, draft.palettes),
      pairingOf(draft),
      guidedSlidersOf(draft),
    ),
  );
}

export function homeOf(draft: Draft): "light" | "dark" | undefined {
  if (!isPicked(draft.palette)) return undefined;
  return paletteById(draft.palette, draft.palettes).home;
}
