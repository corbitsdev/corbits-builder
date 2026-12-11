import type { ReactNode } from "react";
import { fontSheetsOf } from "@corbits-builder/schemas/theme-tokens";
import {
  ChoiceCards,
  type Recommendation,
  type RowWords,
} from "../choice-cards.tsx";
import {
  TypeCard,
  type TypeCardProps,
  type TypeSpecimen,
} from "./type-card.tsx";

type TypographyOption<Id extends string = string> = Omit<
  TypeCardProps,
  "specimen" | "fontsId"
> & { readonly id: Id };

type TypographyWords = {
  /** Names the set of pairings for assistive tech. */
  readonly label: string;
  readonly recommended: string;
  readonly row: RowWords;
  readonly specimen: TypeSpecimen;
};

type TypographyPickerProps<Id extends string = string> = {
  words: TypographyWords;
  pairings: readonly TypographyOption<Id>[];
  selectedPairingId: Id | null;
  recommended?: Recommendation<Id> | undefined;
  onSelectPairing?: ((id: Id) => void) | undefined;
  disabled?: boolean | undefined;
  renderPreview?: (() => ReactNode) | undefined;
};

/** Follows Hi-fi 5 · Typography. */
export function TypographyPicker<Id extends string = string>({
  words,
  pairings,
  selectedPairingId,
  recommended,
  onSelectPairing,
  disabled = false,
  renderPreview,
}: TypographyPickerProps<Id>) {
  const chosen = pairings.find((pairing) => pairing.id === selectedPairingId);
  let preview: ReactNode;
  if (chosen !== undefined && renderPreview !== undefined) {
    preview = renderPreview();
  }
  const sheets = fontSheetsOf(
    pairings.map((pairing) => ({
      "font-display": pairing.headingFont,
      "font-sans": pairing.bodyFont,
      "font-weight-heading": String(pairing.headingWeight),
    })),
  );
  return (
    <>
      {sheets.map((href) => (
        <link key={href} rel="stylesheet" href={href} precedence="default" />
      ))}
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
        row={words.row}
        preview={preview}
        recommended={
          recommended && { ...recommended, label: words.recommended }
        }
      >
        {(pairing, descriptionId) => (
          <TypeCard
            name={pairing.name}
            fontsLabel={pairing.fontsLabel}
            headingFont={pairing.headingFont}
            bodyFont={pairing.bodyFont}
            headingWeight={pairing.headingWeight}
            specimen={words.specimen}
            fontsId={descriptionId}
          />
        )}
      </ChoiceCards>
    </>
  );
}
