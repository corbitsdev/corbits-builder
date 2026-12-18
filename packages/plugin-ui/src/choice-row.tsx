import { Check } from "lucide-react";
import { useId, type ReactNode } from "react";
import styles from "./choice-row.module.css";

/**
 * One option in a list to pick from, as a row the whole width of the list: its mark, a radio for
 * one of several or a box for any of several, then its label and a quieter line under it. The
 * whole row picks. Every list of choices draws its options with it, so they rest, hover and show
 * a pick alike: no fill at rest on whatever ground the list stands, the calm highlight under the
 * pointer, and the picked tint once chosen.
 */
export function ChoiceRow({
  type,
  name,
  id,
  checked,
  onChange,
  disabled = false,
  label,
  description,
  end,
  keyShortcut,
  onPickAgain,
}: {
  type: "radio" | "checkbox";
  /** The radios of one list share a name, so the browser moves the pick between them by arrow keys. */
  name?: string | undefined;
  /** Given to the row's input, so a label or a jump to the choice reaches it. */
  id?: string | undefined;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean | undefined;
  label: ReactNode;
  description?: ReactNode;
  /** A control of the row's own at its end, such as a remove button: outside the pick, so pressing it never picks. */
  end?: ReactNode;
  /** The key that picks the row, where the list takes one, read out with it. */
  keyShortcut?: string | undefined;
  /** Picking a radio that is already picked changes nothing, so the list that acts on it hears it here. */
  onPickAgain?: (() => void) | undefined;
}) {
  const descriptionId = useId();
  return (
    <div
      className={styles.row}
      data-slot="choice-row"
      data-checked={checked ? "" : undefined}
      data-disabled={disabled ? "" : undefined}
    >
      <label className={styles.pick}>
        <span className={styles.mark}>
          <input
            type={type}
            name={name}
            id={id}
            checked={checked}
            disabled={disabled}
            aria-describedby={
              description === undefined ? undefined : descriptionId
            }
            aria-keyshortcuts={keyShortcut}
            onChange={(event) => onChange(event.target.checked)}
            onClick={(event) => {
              // Safari leaves a clicked radio or box unfocused, and the list's arrow keys start
              // from the focused one.
              event.currentTarget.focus();
              if (type === "radio" && checked) onPickAgain?.();
            }}
          />
          {type === "checkbox" ? <Check aria-hidden="true" /> : null}
        </span>
        <span className={styles.text}>
          <span className={styles.label}>{label}</span>
          {description === undefined ? null : (
            <span id={descriptionId} className={styles.description}>
              {description}
            </span>
          )}
        </span>
      </label>
      {end}
    </div>
  );
}
