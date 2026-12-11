import { useId, type ReactNode } from "react";
import {
  RadioGroup,
  type Choice,
} from "@corbits-builder/plugin-ui/choice-segments";
import { RecommendedBox } from "./recommended-box.tsx";
import styles from "./choice-cards.module.css";

type CardChoice = Choice & {
  readonly description?: string | undefined;
};

export type Recommendation<Id extends string = string> = {
  readonly id: Id;
  readonly reason?: string | undefined;
};

export type ChoiceCardsProps<Option extends CardChoice> = {
  label: string;
  options: readonly Option[];
  choice: Option["id"] | null;
  onChoose?: ((id: Option["id"]) => void) | undefined;
  disabled?: boolean | undefined;
  /** Small fits swatches and specimens. Large fits layout diagrams. */
  size?: "small" | "medium" | "large" | undefined;
  preview?: ReactNode;
  recommended?:
    | (Recommendation<Option["id"]> & { readonly label: string })
    | undefined;
  /** Sits over the card, such as a button that enlarges it. */
  beside?: ((option: Option) => ReactNode) | undefined;
  /** The card's radio reads its description from the element with the given id. */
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

/** Every design step offers its options here, so all steps read and move alike. */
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
