import { useId, type ReactNode } from "react";
import { ChoiceRow } from "./choice-row.tsx";
import styles from "./comparison.module.css";

export type ComparisonItem = {
  /** Names the item in the events; unique among the items. */
  id: string;
  title: string;
  /** What the screen draws of the item. */
  body: ReactNode;
  /** A short line under the title, such as what sets the item apart. */
  note?: string | undefined;
};

export type ComparisonProps = {
  /** What the person is choosing, shown above the items and naming the group. */
  label: string;
  items: readonly ComparisonItem[];
  /** The id of the item picked, if any. */
  chosen: string | undefined;
  onChoose: (id: string) => void;
  /** Nothing can be changed, such as while the choice is being sent. */
  disabled?: boolean | undefined;
};

/**
 * Items side by side to pick one of, each on a surface of its own: the shared choice row picks it,
 * and what the screen draws of it stands under the row.
 */
export function Comparison({
  label,
  items,
  chosen,
  onChoose,
  disabled = false,
}: ComparisonProps) {
  const group = useId();
  return (
    <fieldset
      className={styles.comparison}
      data-slot="comparison"
      disabled={disabled}
    >
      <legend className={styles.legend}>{label}</legend>
      <ul className={styles.items}>
        {items.map((item) => (
          <li key={item.id} className={styles.item}>
            <ChoiceRow
              type="radio"
              name={group}
              checked={item.id === chosen}
              disabled={disabled}
              onChange={() => onChoose(item.id)}
              label={item.title}
              description={item.note}
            />
            <div className={styles.body}>{item.body}</div>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
