import type { ReactNode } from "react";
import { ChoiceCards, type Recommendation } from "../choice-cards.tsx";
import {
  TypeCard,
  type TypeCardProps,
  type TypeSpecimen,
} from "./type-card.tsx";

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

type TypographyOption<Id extends string = string> = Omit<
  TypeCardProps,
  "specimen" | "fontsId"
> & { readonly id: Id };

type TypographyWords = {
  /** Names the set of pairings for assistive tech. */
  readonly label: string;
  readonly recommended: string;
  readonly specimen: TypeSpecimen;
};

type TypographyPreviewProps<Id extends string> =
  | {
      /** The chosen pairing replaces its fonts. */
      baseStyle: PreviewStyle;
      renderPreview?:
        | ((theme: PreviewStyle, pairing: TypographyOption<Id>) => ReactNode)
        | undefined;
    }
  | {
      baseStyle?: undefined;
      renderPreview?: (() => ReactNode) | undefined;
    };

type TypographyPickerProps<Id extends string = string> = {
  words: TypographyWords;
  pairings: readonly TypographyOption<Id>[];
  selectedPairingId: Id | null;
  recommended?: Recommendation<Id> | undefined;
  onSelectPairing?: ((id: Id) => void) | undefined;
  disabled?: boolean | undefined;
} & TypographyPreviewProps<Id>;

function withPairing(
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

/** Follows Hi-fi 5 · Typography. */
export function TypographyPicker<Id extends string = string>(
  props: TypographyPickerProps<Id>,
) {
  const {
    words,
    pairings,
    selectedPairingId,
    recommended,
    onSelectPairing,
    disabled = false,
  } = props;
  const chosen = pairings.find((pairing) => pairing.id === selectedPairingId);
  let preview: ReactNode;
  if (chosen !== undefined && props.renderPreview !== undefined) {
    if (props.baseStyle !== undefined)
      preview = props.renderPreview(
        withPairing(props.baseStyle, chosen),
        chosen,
      );
    else preview = props.renderPreview();
  }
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
      preview={preview}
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
