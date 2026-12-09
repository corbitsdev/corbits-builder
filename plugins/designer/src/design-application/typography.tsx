import type { ReactNode } from "react";
import { ChoiceCards, type Recommendation } from "../choice-cards.tsx";
import { TypeCard, type TypeSpecimen } from "./type-card.tsx";

/** A theme as the flat values a preview of the person's app is drawn with. */
export type PreviewStyle = {
  readonly background: string;
  readonly nav: string;
  readonly card: string;
  readonly primary: string;
  readonly primaryForeground: string;
  readonly foreground: string;
  readonly mutedForeground: string;
  readonly border: string;
  readonly success: string;
  readonly successForeground: string;
  readonly warning: string;
  readonly warningForeground: string;
  readonly fontHeading: string;
  readonly fontBody: string;
  readonly fontWeightHeading: number;
  readonly lineHeightHeading?: number | undefined;
  readonly lineHeightBody?: number | undefined;
  readonly radiusSm: string;
  readonly radiusMd: string;
  readonly shadowCard: string;
};

export type TypographyOption<Id extends string = string> = {
  readonly id: Id;
  readonly name: string;
  readonly fontsLabel: string;
  readonly headingFont: string;
  readonly bodyFont: string;
  readonly headingWeight: number;
  readonly headingLineHeight?: number | undefined;
  readonly bodyLineHeight?: number | undefined;
};

export type TypographyWords = {
  /** Names the set of pairings for assistive tech. */
  readonly label: string;
  /** The badge on the recommended pairing. */
  readonly recommended: string;
  /** The sample text each pairing's card is set in. */
  readonly specimen: TypeSpecimen;
};

export type TypographyPickerProps<Id extends string = string> = {
  words: TypographyWords;
  pairings: readonly TypographyOption<Id>[];
  /** The theme the preview is drawn in; the chosen pairing replaces its fonts. */
  baseStyle: PreviewStyle;
  selectedPairingId: Id | null;
  recommended?: Recommendation<Id> | undefined;
  onSelectPairing?: ((id: Id) => void) | undefined;
  disabled?: boolean | undefined;
  /** The live preview set in the chosen pairing, such as a generated sample screen. */
  renderPreview?:
    | ((theme: PreviewStyle, pairing: TypographyOption<Id>) => ReactNode)
    | undefined;
};

/** The base theme with the pairing's fonts in place of its own. */
export function withPairing(
  base: PreviewStyle,
  pairing: TypographyOption,
): PreviewStyle {
  return {
    ...base,
    fontHeading: pairing.headingFont,
    fontBody: pairing.bodyFont,
    fontWeightHeading: pairing.headingWeight,
    lineHeightHeading: pairing.headingLineHeight ?? base.lineHeightHeading,
    lineHeightBody: pairing.bodyLineHeight ?? base.lineHeightBody,
  };
}

/**
 * Typography picker: font pairings as `TypeCard`s under a live preview set in the chosen one, with
 * a `RecommendedBox` beneath the recommended pairing (Hi-fi 5 · Typography).
 */
export function TypographyPicker<Id extends string = string>({
  words,
  pairings,
  baseStyle,
  selectedPairingId,
  recommended,
  onSelectPairing,
  disabled = false,
  renderPreview,
}: TypographyPickerProps<Id>) {
  const chosen = pairings.find((pairing) => pairing.id === selectedPairingId);
  return (
    <ChoiceCards
      label={words.label}
      options={pairings.map((pairing) => ({
        ...pairing,
        label: pairing.name,
        description: pairing.fontsLabel,
      }))}
      choice={selectedPairingId}
      onChoose={onSelectPairing}
      disabled={disabled}
      size="small"
      preview={
        chosen && renderPreview?.(withPairing(baseStyle, chosen), chosen)
      }
      recommended={recommended && { ...recommended, label: words.recommended }}
    >
      {(pairing, descriptionId) => (
        <TypeCard
          name={pairing.name}
          fontsLabel={pairing.fontsLabel}
          headingFont={pairing.headingFont}
          bodyFont={pairing.bodyFont}
          headingWeight={pairing.headingWeight}
          headingLineHeight={pairing.headingLineHeight}
          bodyLineHeight={pairing.bodyLineHeight}
          specimen={words.specimen}
          fontsId={descriptionId}
        />
      )}
    </ChoiceCards>
  );
}
