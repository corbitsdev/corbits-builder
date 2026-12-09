import { useId, type ReactNode } from "react";
import {
  RadioGroup,
  type Choice,
} from "@corbits-builder/plugin-ui/choice-segments";
import { RecommendedBox } from "./recommended-box.tsx";
import styles from "./choice-cards.module.css";

export type CardChoice = Choice & {
  /** A line on the card that says more than its name, read after the name. */
  readonly description?: string | undefined;
};

/** The option a step recommends, and why when there is a reason to give. */
export type Recommendation<Id extends string = string> = {
  readonly id: Id;
  readonly reason?: string | undefined;
};

export type ChoiceCardsProps<Option extends CardChoice> = {
  /** Names the set for assistive tech. */
  label: string;
  options: readonly Option[];
  /** The id of the option chosen; null until the person picks one. */
  choice: Option["id"] | null;
  onChoose?: ((id: Option["id"]) => void) | undefined;
  disabled?: boolean | undefined;
  /** Card width: small fits swatches and specimens, large fits layout diagrams. */
  size?: "small" | "medium" | "large" | undefined;
  /** A preview of the chosen option, drawn above the cards. */
  preview?: ReactNode;
  /** The recommended option, with the badge's label. */
  recommended?:
    | (Recommendation<Option["id"]> & { readonly label: string })
    | undefined;
  /** A control of the option's own over its card, such as one that enlarges it. */
  beside?: ((option: Option) => ReactNode) | undefined;
  /**
   * Draws the inside of an option's card. The card's description takes the id given, since the
   * card's radio reads its description from there.
   */
  children: (option: Option, descriptionId: string) => ReactNode;
};

const LOOK = {
  slot: "choice-cards-grid",
  group: styles.cards,
  option: styles.card,
  item: styles.item,
};

function joinIds(ids: readonly (string | false)[]): string | undefined {
  const present = ids.filter((id) => id !== false);
  if (present.length === 0) return undefined;
  return present.join(" ");
}

/**
 * The options of a design step as cards in a grid, one of which the person picks. Every step
 * offers its options this way, so they read and move alike: the same card, the same keys, the
 * recommendation under its card. The grid fits as many cards to a row as the pane has room for.
 */
export function ChoiceCards<Option extends CardChoice>({
  label,
  options,
  choice,
  onChoose,
  disabled = false,
  size = "medium",
  preview,
  recommended,
  beside,
  children,
}: ChoiceCardsProps<Option>) {
  const base = useId();
  const recommendationId = `${base}-recommended`;
  const descriptionId = (option: Option) => `${base}-${option.id}-description`;
  return (
    <div className={styles.root} data-slot="choice-cards" data-size={size}>
      {preview}
      <RadioGroup
        label={label}
        options={options}
        choice={choice}
        onChoose={(id) => onChoose?.(id)}
        disabled={disabled}
        grid
        look={LOOK}
        description={(option) =>
          joinIds([
            option.description !== undefined && descriptionId(option),
            option.id === recommended?.id && recommendationId,
          ])
        }
        beside={(option) => (
          <>
            {beside?.(option)}
            {option.id === recommended?.id && (
              <RecommendedBox
                id={recommendationId}
                label={recommended.label}
                reason={recommended.reason}
              />
            )}
          </>
        )}
      >
        {(option) => children(option, descriptionId(option))}
      </RadioGroup>
    </div>
  );
}
