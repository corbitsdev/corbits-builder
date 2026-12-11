import type { ReactNode } from "react";
import {
  ChoiceCards,
  type Recommendation,
  type RowWords,
} from "../choice-cards.tsx";
import { ThemeCard, type ThemeCardProps } from "./theme-card.tsx";

type ColorThemeOption = Omit<ThemeCardProps, "descriptionId"> & {
  readonly id: string;
};

type ColorThemeWords = {
  /** Names the set of palettes for assistive tech. */
  readonly label: string;
  readonly recommended: string;
  readonly row: RowWords;
};

export type ColorThemePickerProps<Palette extends ColorThemeOption> = {
  words: ColorThemeWords;
  palettes: readonly Palette[];
  selectedPaletteId: Palette["id"] | null;
  recommended?: Recommendation<Palette["id"]> | undefined;
  onSelectPalette?: ((id: Palette["id"]) => void) | undefined;
  disabled?: boolean | undefined;
  renderPreview?: ((palette: Palette) => ReactNode) | undefined;
};

/** Follows Hi-fi 4 · Color theme. */
export function ColorThemePicker<Palette extends ColorThemeOption>({
  words,
  palettes,
  selectedPaletteId,
  recommended,
  onSelectPalette,
  disabled = false,
  renderPreview,
}: ColorThemePickerProps<Palette>) {
  const chosen = palettes.find((palette) => palette.id === selectedPaletteId);
  return (
    <ChoiceCards<Palette & { label: string }>
      label={words.label}
      options={palettes.map((palette) => ({ ...palette, label: palette.name }))}
      choice={selectedPaletteId}
      onChoose={onSelectPalette}
      disabled={disabled}
      size="small"
      row={words.row}
      preview={chosen && renderPreview?.(chosen)}
      recommended={recommended && { ...recommended, label: words.recommended }}
    >
      {(palette, descriptionId) => (
        <ThemeCard
          name={palette.name}
          description={palette.description}
          swatches={palette.swatches}
          descriptionId={descriptionId}
        />
      )}
    </ChoiceCards>
  );
}
