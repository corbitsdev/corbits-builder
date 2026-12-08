/**
 * The comment pin and the box a comment is written in, as the hi-fi flow draws them. The pin's tip
 * is its bottom-left corner, the spot it points at; the box opens beside it.
 */
import { Plus } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent } from "react";
import styles from "./comment.module.css";

/**
 * Placing: the white pin with a +, before a click. New: blue with no number yet, while its
 * comment is written. Placed: numbered. Open: numbered, its comment showing.
 */
export type PinState = "placing" | "new" | "placed" | "open";

type PinProps = {
  state: PinState;
  number?: number;
  /** What the pin says to assistive tech, such as "Comment on Rounded corners". */
  label: string;
  onClick?: () => void;
  className?: string;
};

export function CommentPin({
  state,
  number,
  label,
  onClick,
  className,
}: PinProps) {
  const face =
    state === "placing" ? (
      <Plus size={12} strokeWidth={2.5} aria-hidden />
    ) : state === "new" ? null : (
      number
    );
  const shared = {
    className: [styles.pin, className].filter(Boolean).join(" "),
    "data-slot": "comment-pin",
    "data-state": state,
  };
  if (onClick === undefined)
    return (
      <span {...shared} role="img" aria-label={label}>
        {face}
      </span>
    );
  return (
    <button
      {...shared}
      type="button"
      aria-label={label}
      aria-expanded={state === "placing" ? undefined : state !== "placed"}
      onClick={onClick}
    >
      {face}
    </button>
  );
}

/** Enter saves and Escape cancels; Shift+Enter, and Enter that ends an IME composition, add a line. */
function keyOf(event: KeyboardEvent<HTMLTextAreaElement>) {
  // Safari ends a composition with an Enter whose isComposing is already false.
  if (event.nativeEvent.isComposing || event.keyCode === 229) return null;
  if (event.key === "Escape") return "cancel";
  if (event.key === "Enter" && !event.shiftKey) return "save";
  return null;
}

type BoxProps = {
  value: string;
  onChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
  /** The field's name for assistive tech, such as "Comment on Rounded corners". */
  label: string;
  save: string;
  cancel: string;
  disabled?: boolean;
  className?: string;
};

export function CommentBox({
  value,
  onChange,
  onSave,
  onCancel,
  label,
  save,
  cancel,
  disabled = false,
  className,
}: BoxProps) {
  const field = useRef<HTMLTextAreaElement>(null);
  const empty = value.trim().length === 0;
  // The box opens to be written in, with the cursor after any words it already has.
  useEffect(() => {
    const element = field.current;
    if (element === null) return;
    element.focus({ preventScroll: true });
    element.setSelectionRange(element.value.length, element.value.length);
  }, []);
  return (
    <div
      className={[styles.box, className].filter(Boolean).join(" ")}
      data-slot="comment-box"
      role="group"
      aria-label={label}
    >
      <textarea
        ref={field}
        className={styles.field}
        value={value}
        rows={2}
        aria-label={label}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          const key = keyOf(event);
          if (key === null) return;
          event.preventDefault();
          if (key === "cancel") onCancel();
          else if (!empty) onSave();
        }}
      />
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.cancel}
          disabled={disabled}
          onClick={onCancel}
        >
          {cancel}
        </button>
        <button
          type="button"
          className={styles.save}
          disabled={disabled || empty}
          onClick={onSave}
        >
          {save}
        </button>
      </div>
    </div>
  );
}
