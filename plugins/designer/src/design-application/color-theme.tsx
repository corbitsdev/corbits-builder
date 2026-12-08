/**
 * Color Theme picker: live app preview above composable `ThemeCard`s with a `RecommendedBox`
 * beneath the recommended palette (Hi-fi 4 · Colour theme).
 */
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { RecommendedBox } from "./recommended-box.tsx";
import { ThemeCard } from "./theme-card.tsx";
import { ThemePreview, type PreviewStyle } from "./theme-preview.tsx";
import styles from "./color-theme.module.css";

export type ColorThemeOption<Id extends string = string> = {
  readonly id: Id;
  readonly name: string;
  readonly description: string;
  readonly swatches: readonly [string, string, string, string];
  readonly previewStyle: PreviewStyle;
};

export type ColorThemePickerProps<Id extends string = string> = {
  label?: string | undefined;
  palettes: readonly ColorThemeOption<Id>[];
  selectedPaletteId: Id;
  recommendedPaletteId?: Id | undefined;
  recommendedLabel?: string | undefined;
  recommendedReason?: string | undefined;
  onSelectPalette: (id: Id) => void;
  disabled?: boolean | undefined;
  /** Optional custom live preview slot (used when a generated sample screen is supplied). */
  renderPreview?: ((palette: ColorThemeOption<Id>) => ReactNode) | undefined;
};

const ARROW_STEPS: Readonly<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

export function ColorThemePicker<Id extends string = string>({
  label = "Colour themes",
  palettes,
  selectedPaletteId,
  recommendedPaletteId,
  recommendedLabel,
  recommendedReason,
  onSelectPalette,
  disabled = false,
  renderPreview,
}: ColorThemePickerProps<Id>) {
  const cardRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const activePalette =
    palettes.find((palette) => palette.id === selectedPaletteId) ?? palettes[0];

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const step = ARROW_STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = (index + step + palettes.length) % palettes.length;
    const target = palettes[next];
    if (target === undefined) return;
    onSelectPalette(target.id);
    cardRefs.current[next]?.focus();
  };

  const selectedIndex =
    activePalette === undefined
      ? -1
      : palettes.findIndex((palette) => palette.id === activePalette.id);
  const tabStop = Math.max(0, selectedIndex);

  return (
    <div className={styles.root} data-slot="color-theme-picker">
      {activePalette === undefined ? null : renderPreview !== undefined ? (
        renderPreview(activePalette)
      ) : (
        <ThemePreview
          theme={activePalette.previewStyle}
          size="stage"
          decorative={false}
        />
      )}
      <div
        className={styles.row}
        role="radiogroup"
        aria-label={label}
        data-slot="color-theme-row"
      >
        {palettes.map((palette, index) => {
          const isRecommended =
            palette.id === recommendedPaletteId &&
            recommendedReason !== undefined;
          return (
            <div key={palette.id} className={styles.column}>
              <ThemeCard
                paletteId={palette.id}
                name={palette.name}
                description={palette.description}
                swatches={palette.swatches}
                selected={palette.id === activePalette?.id}
                disabled={disabled}
                tabIndex={index === tabStop ? 0 : -1}
                onSelect={() => {
                  if (!disabled) onSelectPalette(palette.id);
                }}
                onKeyDown={(event) => handleKeyDown(event, index)}
                buttonRef={(element) => {
                  cardRefs.current[index] = element;
                }}
              />
              {isRecommended ? (
                <RecommendedBox
                  label={recommendedLabel}
                  reason={recommendedReason}
                />
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
