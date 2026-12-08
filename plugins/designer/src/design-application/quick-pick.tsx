/**
 * Quick Pick grid: composes `QuickDesignCard` into a keyboard-navigable 3x2 selection grid.
 */
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { QuickDesignCard } from "./quick-design-card.tsx";
import styles from "./quick-pick.module.css";

export type QuickPickItem<Id extends string = string> = {
  readonly id: Id;
  readonly name: string;
  readonly preview: ReactNode;
};

export type QuickPickProps<Id extends string = string> = {
  label?: string | undefined;
  designs: readonly QuickPickItem<Id>[];
  selectedDesignId: Id | null;
  onSelectDesign: (id: Id | null) => void;
  disabled?: boolean | undefined;
};

const ARROW_STEPS: Readonly<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 3,
  ArrowLeft: -1,
  ArrowUp: -3,
};

export function QuickPick<Id extends string = string>({
  label = "Quick designs",
  designs,
  selectedDesignId,
  onSelectDesign,
  disabled = false,
}: QuickPickProps<Id>) {
  const cardRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const handleSelect = (id: Id) => {
    if (disabled) return;
    onSelectDesign(selectedDesignId === id ? null : id);
  };

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const step = ARROW_STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = (index + step + designs.length) % designs.length;
    const target = designs[next];
    if (target === undefined) return;
    onSelectDesign(target.id);
    cardRefs.current[next]?.focus();
  };

  const selectedIndex =
    selectedDesignId === null
      ? -1
      : designs.findIndex((design) => design.id === selectedDesignId);
  const tabStop = Math.max(0, selectedIndex);

  return (
    <div
      className={styles.grid}
      role="radiogroup"
      aria-label={label}
      data-slot="quick-pick-grid"
    >
      {designs.map((design, index) => (
        <QuickDesignCard
          key={design.id}
          designId={design.id}
          name={design.name}
          preview={design.preview}
          selected={design.id === selectedDesignId}
          disabled={disabled}
          tabIndex={index === tabStop ? 0 : -1}
          onSelect={() => handleSelect(design.id)}
          onKeyDown={(event) => handleKeyDown(event, index)}
          buttonRef={(element) => {
            cardRefs.current[index] = element;
          }}
        />
      ))}
    </div>
  );
}
