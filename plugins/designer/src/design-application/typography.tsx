/**
 * Typography picker: live app preview above composable `TypeCard`s with a `RecommendedBox`
 * beneath the recommended font pairing (Hi-fi 5 · Typography).
 */
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { RecommendedBox } from "./recommended-box.tsx";
import { ThemePreview, type PreviewStyle } from "./theme-preview.tsx";
import { TypeCard } from "./type-card.tsx";
import styles from "./typography.module.css";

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

export type TypographyPickerProps<Id extends string = string> = {
  label?: string | undefined;
  pairings: readonly TypographyOption<Id>[];
  /** Base theme style whose font properties update live as the person picks pairings. */
  baseStyle: PreviewStyle;
  selectedPairingId: Id;
  recommendedPairingId?: Id | undefined;
  recommendedLabel?: string | undefined;
  recommendedReason?: string | undefined;
  onSelectPairing: (id: Id) => void;
  disabled?: boolean | undefined;
  /** Optional custom live preview slot (used when a generated sample screen is supplied). */
  renderPreview?:
    | ((theme: PreviewStyle, pairing: TypographyOption<Id>) => ReactNode)
    | undefined;
};

const ARROW_STEPS: Readonly<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

export function TypographyPicker<Id extends string = string>({
  label = "Typography pairings",
  pairings,
  baseStyle,
  selectedPairingId,
  recommendedPairingId,
  recommendedLabel,
  recommendedReason,
  onSelectPairing,
  disabled = false,
  renderPreview,
}: TypographyPickerProps<Id>) {
  const cardRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const activePairing =
    pairings.find((pairing) => pairing.id === selectedPairingId) ?? pairings[0];

  const previewTheme: PreviewStyle =
    activePairing === undefined
      ? baseStyle
      : {
          ...baseStyle,
          fontHeading: activePairing.headingFont,
          fontBody: activePairing.bodyFont,
          fontWeightHeading: activePairing.headingWeight,
          lineHeightHeading:
            activePairing.headingLineHeight ?? baseStyle.lineHeightHeading,
          lineHeightBody:
            activePairing.bodyLineHeight ?? baseStyle.lineHeightBody,
        };

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const step = ARROW_STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = (index + step + pairings.length) % pairings.length;
    const target = pairings[next];
    if (target === undefined) return;
    onSelectPairing(target.id);
    cardRefs.current[next]?.focus();
  };

  const selectedIndex =
    activePairing === undefined
      ? -1
      : pairings.findIndex((pairing) => pairing.id === activePairing.id);
  const tabStop = Math.max(0, selectedIndex);

  return (
    <div className={styles.root} data-slot="typography-picker">
      {activePairing === undefined ? null : renderPreview !== undefined ? (
        renderPreview(previewTheme, activePairing)
      ) : (
        <ThemePreview theme={previewTheme} size="stage" decorative={false} />
      )}
      <div
        className={styles.row}
        role="radiogroup"
        aria-label={label}
        data-slot="typography-row"
      >
        {pairings.map((pairing, index) => {
          const isRecommended =
            pairing.id === recommendedPairingId &&
            recommendedReason !== undefined;
          return (
            <div key={pairing.id} className={styles.column}>
              <TypeCard
                pairingId={pairing.id}
                name={pairing.name}
                fontsLabel={pairing.fontsLabel}
                headingFont={pairing.headingFont}
                bodyFont={pairing.bodyFont}
                headingWeight={pairing.headingWeight}
                headingLineHeight={pairing.headingLineHeight}
                bodyLineHeight={pairing.bodyLineHeight}
                selected={pairing.id === activePairing?.id}
                disabled={disabled}
                tabIndex={index === tabStop ? 0 : -1}
                onSelect={() => {
                  if (!disabled) onSelectPairing(pairing.id);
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
