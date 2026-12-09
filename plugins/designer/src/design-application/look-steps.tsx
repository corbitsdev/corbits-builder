/**
 * The color theme and typography steps: palettes and pairings as cards under the person's own
 * sample page, drawn in the set the picks so far make.
 */
import { useMemo, type ComponentType } from "react";
import {
  fromTokenFile,
  type Look,
} from "@corbits-builder/schemas/theme-tokens";
import type { FrameProps } from "../review/view.tsx";
import { ColorThemePicker } from "./color-theme.tsx";
import { text } from "./definition.ts";
import { cornerStop, type Draft } from "./guided.ts";
import { pageWithLook } from "./page-look.ts";
import {
  composeSet,
  cornersAt,
  pairingById,
  pairings,
  paletteById,
  palettes,
  swatchesOf,
  typefacesOf,
} from "./palettes-and-pairings.ts";
import { isPicked } from "./schema.ts";
import type { PreviewStyle } from "./typography.tsx";
import { TypographyPicker } from "./typography.tsx";
import styles from "./steps.module.css";

export type LookStepProps = {
  draft: Draft;
  setDraft(change: Draft): void;
  disabled: boolean;
  sample: string;
  Frame: ComponentType<FrameProps>;
};

// The frame draws a page from a design bundle's files, where the page is this one.
const PAGE = "designs/index.html";
// The preview is the caller's own page, so the picker's flat theme carries no card shadow.
const NO_SHADOW = "none";

// The frame reports screens, the screen shown and tagged places; a preview needs none of them.
const ignore = () => undefined;

const paletteWords: Readonly<Record<string, string>> = text.palettes;

const paletteOptions = palettes.map((palette) => {
  const description = paletteWords[palette.id];
  if (description === undefined)
    throw new Error(`The ${palette.id} palette has no words`);
  return {
    id: palette.id,
    name: palette.name,
    description,
    swatches: swatchesOf(palette),
  };
});

const pairingOptions = pairings.map((pairing) => {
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

// The look the picks so far make; before a pairing is picked, the first one sets the type.
function lookOf(draft: Draft): Look | undefined {
  if (!isPicked(draft.palette)) return undefined;
  let pairing = pairings[0];
  if (isPicked(draft.pairing)) pairing = pairingById(draft.pairing);
  if (pairing === undefined) throw new Error("There are no pairings");
  return fromTokenFile(
    composeSet(
      paletteById(draft.palette),
      pairing,
      cornersAt(cornerStop(draft)),
    ),
  );
}

function token(look: Look, name: string): string {
  const value = look.light[name];
  if (value === undefined) throw new Error(`A composed set has no ${name}`);
  return value;
}

// The flat theme the typography picker takes, from the same composed look the preview draws.
function previewStyleOf(look: Look, headingWeight: number): PreviewStyle {
  return {
    background: token(look, "background"),
    nav: token(look, "nav"),
    card: token(look, "card"),
    primary: token(look, "primary"),
    primaryForeground: token(look, "primary-foreground"),
    foreground: token(look, "foreground"),
    mutedForeground: token(look, "muted-foreground"),
    border: token(look, "border"),
    success: token(look, "success"),
    successForeground: token(look, "success-foreground"),
    warning: token(look, "warning"),
    warningForeground: token(look, "warning-foreground"),
    fontHeading: token(look, "font-display"),
    fontBody: token(look, "font-sans"),
    fontWeightHeading: headingWeight,
    radiusSm: token(look, "radius-sm"),
    radiusMd: token(look, "radius"),
    shadowCard: NO_SHADOW,
  };
}

function Preview({
  sample,
  look,
  Frame,
}: {
  sample: string;
  look: Look;
  Frame: LookStepProps["Frame"];
}) {
  return (
    <span className={styles.preview} inert>
      <span className={styles.page}>
        <Frame
          files={{ [PAGE]: pageWithLook(sample, look) }}
          device="desktop"
          tagging={false}
          onScreens={ignore}
          onShown={ignore}
          onTag={ignore}
        />
      </span>
    </span>
  );
}

export function ColorStep({
  draft,
  setDraft,
  disabled,
  sample,
  Frame,
}: LookStepProps) {
  // The host reads the draft afresh only when it changes, so the preview redraws only then.
  const look = useMemo(() => lookOf(draft), [draft]);
  let selected: string | null = null;
  if (isPicked(draft.palette)) selected = draft.palette;
  return (
    <ColorThemePicker
      words={{ label: text.steps.color.label, recommended: text.recommended }}
      palettes={paletteOptions}
      selectedPaletteId={selected}
      onSelectPalette={(id) => setDraft({ palette: id })}
      disabled={disabled}
      renderPreview={() =>
        look && <Preview sample={sample} look={look} Frame={Frame} />
      }
    />
  );
}

export function TypographyStep({
  draft,
  setDraft,
  disabled,
  sample,
  Frame,
}: LookStepProps) {
  const { pairing } = draft;
  const look = useMemo(() => lookOf(draft), [draft]);
  if (look === undefined) return null;
  let selected: string | null = null;
  let weight = pairingOptions[0]?.headingWeight;
  if (isPicked(pairing)) {
    selected = pairing;
    weight = pairingById(pairing).headingWeight;
  }
  if (weight === undefined) throw new Error("There are no pairings");
  const { label, specimen } = text.steps.typography;
  return (
    <TypographyPicker
      words={{ label, recommended: text.recommended, specimen }}
      pairings={pairingOptions}
      baseStyle={previewStyleOf(look, weight)}
      selectedPairingId={selected}
      onSelectPairing={(id) => setDraft({ pairing: id })}
      disabled={disabled}
      renderPreview={() => (
        <Preview sample={sample} look={look} Frame={Frame} />
      )}
    />
  );
}
