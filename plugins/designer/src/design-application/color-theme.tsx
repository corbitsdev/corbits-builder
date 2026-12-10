import type { ReactNode } from "react";
import { ChoiceCards, type Recommendation } from "../choice-cards.tsx";
import { ThemeCard } from "./theme-card.tsx";

export type ColorThemeOption<Id extends string = string> = {
  readonly id: Id;
  readonly name: string;
  readonly description: string;
  readonly swatches: readonly [string, string, string, string];
};

export type ColorThemeWords = {
  /** Names the set of palettes for assistive tech. */
  readonly label: string;
  /** The badge on the recommended palette. */
  readonly recommended: string;
};

export type ColorThemePickerProps<Palette extends ColorThemeOption> = {
  words: ColorThemeWords;
  palettes: readonly Palette[];
  selectedPaletteId: Palette["id"] | null;
  recommended?: Recommendation<Palette["id"]> | undefined;
  onSelectPalette?: ((id: Palette["id"]) => void) | undefined;
  disabled?: boolean | undefined;
  /** The live preview of the chosen palette, such as a generated sample screen. */
  renderPreview?: ((palette: Palette) => ReactNode) | undefined;
};

/**
 * Colour theme picker: palettes as `ThemeCard`s under a live preview of the chosen one, with a
 * `RecommendedBox` beneath the recommended palette (Hi-fi 4 · Colour theme).
 */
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
