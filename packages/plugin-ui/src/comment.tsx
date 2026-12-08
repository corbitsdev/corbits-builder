/**
 * The comment pin and the box a comment is written in, as the hi-fi flow draws them. The pin's tip
 * is its bottom-left corner, the spot it points at; the box opens beside it.
 */
import { Plus } from "lucide-react";
import { useEffect, useRef } from "react";
import { COMMENT_MAX_LENGTH, commentKey } from "./comments.ts";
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
};

export function CommentPin({ state, number, label, onClick }: PinProps) {
  const face =
    state === "placing" ? (
      <Plus size={12} strokeWidth={2.5} aria-hidden />
    ) : state === "new" ? null : (
      number
    );
  const shared = {
    className: styles.pin,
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

type BoxProps = {
  value: string;
  onChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
  /** The field's name for assistive tech, such as "Comment on Rounded corners". */
  label: string;
  save: string;
  cancel: string;
} & (
  | { onRemove?: undefined; remove?: undefined }
  | {
      /** Deletes a placed comment. */
      onRemove: () => void;
      remove: string;
    }
);

export function CommentBox({
  value,
  onChange,
  onSave,
  onCancel,
  label,
  save,
  cancel,
  onRemove,
  remove,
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
      className={styles.box}
      data-slot="comment-box"
      role="group"
      aria-label={label}
    >
      <textarea
        ref={field}
        className={styles.field}
        value={value}
        rows={2}
        maxLength={COMMENT_MAX_LENGTH}
        aria-label={label}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          const key = commentKey({
            key: event.key,
            shiftKey: event.shiftKey,
            isComposing: event.nativeEvent.isComposing,
            keyCode: event.nativeEvent.keyCode,
          });
          if (key === null) return;
          event.preventDefault();
          if (key === "cancel") onCancel();
          else if (!empty) onSave();
        }}
      />
      <div className={styles.actions}>
        {onRemove !== undefined && (
          <button type="button" className={styles.remove} onClick={onRemove}>
            {remove}
          </button>
        )}
        <button type="button" className={styles.cancel} onClick={onCancel}>
          {cancel}
        </button>
        <button
          type="button"
          className={styles.save}
          disabled={empty}
          onClick={onSave}
        >
          {save}
        </button>
      </div>
    </div>
  );
}
