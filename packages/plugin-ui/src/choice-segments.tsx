/**
 * A few unordered choices side by side as segments, the interface's default way to choose; choices
 * too long for that as rows; and the radio group other choice controls are built on.
 */
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Select } from "@corbits/react-ui";
import styles from "./choice-segments.module.css";

export type Choice = { readonly id: string; readonly label: string };

export type ChoiceProps<Option extends Choice> = {
  /** Given to the chosen option, so a label or a jump to the choice reaches it. */
  id?: string;
  /** Names the set for assistive tech. */
  label: string;
  options: readonly Option[];
  /** The id of the option chosen. */
  choice: string;
  onChoose: (id: string) => void;
  disabled?: boolean;
};

const ARROW_STEP: Readonly<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

/** The chosen option's place, or the first when the choice is not one of them. */
export function chosenIndex(
  options: readonly Choice[],
  choice: string,
): number {
  return Math.max(
    0,
    options.findIndex((option) => option.id === choice),
  );
}

/**
 * Where an arrow key moves from an option, or undefined for any other key and for a key that
 * leads nowhere but where it is, so the page keeps that key. Options run in reading order, columns
 * to a row: left and right move to the option beside, wrapping at the ends; up and down move a
 * row, wrapping at the far end, to the same column or the last option of a shorter row. With every
 * option in one row, up and down move to the option beside, as in a native radio group.
 */
export function arrowTarget(
  key: string,
  index: number,
  count: number,
  columns = 1,
): number | undefined {
  const step = ARROW_STEP[key];
  if (step === undefined) return undefined;
  const vertical = key === "ArrowUp" || key === "ArrowDown";
  let next = (index + step + count) % count;
  if (vertical && columns > 1 && columns < count) {
    const rows = Math.ceil(count / columns);
    const row = (Math.floor(index / columns) + step + rows) % rows;
    next = Math.min(row * columns + (index % columns), count - 1);
  }
  if (next === index) return undefined;
  return next;
}

/** How many options share the first row, from the top edge each one is laid out at. */
export function firstRowLength(tops: readonly number[]): number {
  const first = tops[0];
  if (first === undefined) return 0;
  const below = tops.findIndex((top) => Math.abs(top - first) >= 1);
  if (below === -1) return tops.length;
  return below;
}

/**
 * Options as a radio group: one tab stop, on the chosen option, and arrow keys move the choice. A
 * null choice, or one that is none of the options, means nothing is chosen: nothing is checked,
 * the tab stop is on the first option, and an arrow key or a press chooses, as in a native radio
 * group.
 */
export function RadioGroup<Option extends Choice>({
  id,
  label,
  options,
  choice,
  onChoose,
  disabled = false,
  grid = false,
  look,
  beside,
  description,
  children,
}: Omit<ChoiceProps<Option>, "choice" | "onChoose"> & {
  choice: string | null;
  onChoose: (id: Option["id"]) => void;
  /**
   * The options wrap into rows, so up and down move a row. Columns are counted from the layout at
   * each press, because the room the group gets decides how many there are.
   */
  grid?: boolean | undefined;
  look: { slot: string; group: string; option: string; item?: string };
  /**
   * Drawn after an option, outside its button: a note under it, say, or a control that can't go
   * inside a button. Both share one element with the look's item class.
   */
  beside?: ((option: Option) => ReactNode) | undefined;
  /**
   * The ids of the elements that describe an option, read after its short name, such as a line on
   * the card or a recommendation beside it.
   */
  description?: ((option: Option) => string | undefined) | undefined;
  children: (option: Option) => ReactNode;
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const chosen = options.findIndex((option) => option.id === choice);
  const stop = Math.max(0, chosen);
  const columns = () => {
    if (!grid) return 1;
    return firstRowLength(
      buttons.current.map((button) => button?.getBoundingClientRect().top ?? 0),
    );
  };
  const move = (event: KeyboardEvent, index: number) => {
    const next = arrowTarget(event.key, index, options.length, columns());
    if (next === undefined) return;
    event.preventDefault();
    onChoose(options[next]!.id);
    buttons.current[next]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={look.group}
      data-slot={look.slot}
    >
      {options.map((option, index) => {
        const button = (
          <button
            key={option.id}
            ref={(element) => {
              buttons.current[index] = element;
            }}
            id={index === stop ? id : undefined}
            type="button"
            role="radio"
            aria-label={option.label}
            aria-describedby={description?.(option)}
            aria-checked={index === chosen}
            tabIndex={index === stop ? 0 : -1}
            disabled={disabled}
            className={look.option}
            onClick={() => onChoose(option.id)}
            onKeyDown={(event) => move(event, index)}
          >
            {children(option)}
          </button>
        );
        if (beside === undefined) return button;
        return (
          <div key={option.id} className={look.item}>
            {button}
            {beside(option)}
          </div>
        );
      })}
    </div>
  );
}

/**
 * A label as wide as it is in bold, so turning bold when chosen moves nothing beside it. `heaviest`
 * is the boldest weight the label is drawn in, for a label that grows bolder than semibold.
 */
export function BoldWidth({
  children,
  heaviest = "semibold",
}: {
  children: string;
  heaviest?: "semibold" | "bold";
}) {
  return (
    <span
      className={styles.boldWidth}
      data-label={children}
      data-heaviest={heaviest === "bold" ? "bold" : undefined}
    >
      {children}
    </span>
  );
}

const SEGMENTS = {
  slot: "choice-segments",
  group: styles.segments,
  option: styles.segment,
};

/**
 * A few unordered choices side by side; the default way to choose. Nothing is chosen while choice
 * is null, so a decision the person must make is not made for them.
 */
export function ChoiceSegments(
  props: Omit<ChoiceProps<Choice>, "choice"> & { choice: string | null },
) {
  return (
    <RadioGroup {...props} look={SEGMENTS}>
      {(option) => <BoldWidth>{option.label}</BoldWidth>}
    </RadioGroup>
  );
}

/**
 * Segments where there is room for them, a list where there is not, because segments never wrap.
 * The room is that of the nearest container named choices: a card's body, or a page that takes the
 * name. The list opens on unset, a line that cannot be chosen, while nothing is chosen. A set that
 * always has a choice leaves it out.
 */
export function ChoiceSegmentsOrList(
  props: Omit<ChoiceProps<Choice>, "choice"> & {
    choice: string | null;
    unset?: string | undefined;
  },
) {
  const { unset, ...segments } = props;
  const { label, options, choice, onChoose, disabled } = segments;
  return (
    <>
      <span className={styles.wide}>
        <ChoiceSegments {...segments} />
      </span>
      <span className={styles.narrow}>
        <Select
          aria-label={label}
          value={choice ?? ""}
          disabled={disabled}
          onChange={(event) => onChoose(event.target.value)}
        >
          {unset === undefined ? null : (
            <option value="" disabled>
              {unset}
            </option>
          )}
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </Select>
      </span>
    </>
  );
}

const ROWS = {
  slot: "choice-rows",
  group: styles.rows,
  option: styles.row,
};

/**
 * Choices too long to sit side by side, such as plans or prices, as rows the whole width of the
 * set. Nothing is chosen while choice is null, so a list where the person must pick does not pick
 * for them.
 */
export function ChoiceRows(
  props: Omit<ChoiceProps<Choice>, "choice"> & { choice: string | null },
) {
  return (
    <RadioGroup {...props} look={ROWS}>
      {(option) => <span className={styles.rowLabel}>{option.label}</span>}
    </RadioGroup>
  );
}
