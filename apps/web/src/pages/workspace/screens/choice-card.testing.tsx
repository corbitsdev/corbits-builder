import { useState, type ReactNode } from "react";
import {
  ChoiceCards,
  type ChoiceCardsProps,
} from "@plugins/designer/src/design-application/choice-cards.tsx";

export type OneCardProps = {
  chosen: boolean;
  disabled: boolean;
  onChoose?: (() => void) | undefined;
};

/**
 * One option's card as a design step draws it, for the cards' stories. A card shows chosen or
 * disabled only through the step's own props, so a story of one card goes through them too.
 */
export function OneCard({
  label,
  size,
  chosen,
  disabled,
  onChoose,
  beside,
  children,
}: OneCardProps & {
  label: string;
  size?: ChoiceCardsProps<{ id: string; label: string }>["size"];
  beside?: ReactNode;
  children: ReactNode;
}) {
  const [picked, setPicked] = useState(chosen);
  let choice: string | null = null;
  if (picked) choice = "card";
  return (
    <ChoiceCards
      label={label}
      options={[{ id: "card", label }]}
      choice={choice}
      disabled={disabled}
      size={size}
      onChoose={() => {
        setPicked((current) => !current);
        onChoose?.();
      }}
      beside={() => beside}
    >
      {() => children}
    </ChoiceCards>
  );
}
