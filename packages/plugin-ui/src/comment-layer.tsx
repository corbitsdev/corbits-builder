/**
 * Comments on any part of a screen, as the hi-fi flow draws them. A CommentLayer holds the comments;
 * each CommentArea inside it is a part that takes them. Over an area the cursor becomes the white
 * pin with a +, and its tip is the spot a click places the comment on.
 */
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { CommentBox, CommentPin } from "./comment.tsx";
import {
  commented,
  pinsOn,
  type Comment,
  type CommentEvent,
  type CommentPoint,
  type Comments,
} from "./comments.ts";
import styles from "./comment-layer.module.css";

/** What the layer says, from the screen's own wording. */
export type CommentWords = {
  /** The name of an area, and of the field its comment is written in, such as "Comment on Rounded corners". */
  commentOn: (label: string) => string;
  /** A placed pin's name, such as "Comment 2 on Rounded corners". */
  pin: (number: number, label: string) => string;
  comment: string;
  cancel: string;
};

type Layer = {
  state: Comments;
  send: (event: CommentEvent) => void;
  words: CommentWords;
  disabled: boolean;
  bounds: RefObject<HTMLDivElement | null>;
};

const LayerContext = createContext<Layer | null>(null);

function useLayer(): Layer {
  const layer = useContext(LayerContext);
  if (layer === null)
    throw new Error("A CommentArea needs a CommentLayer around it.");
  return layer;
}

type LayerProps = {
  comments: readonly Comment[];
  onComments: (comments: Comment[]) => void;
  words: CommentWords;
  /** Nothing takes a comment, as while an answer is on its way. */
  disabled?: boolean;
  className?: string;
  children: ReactNode;
};

export function CommentLayer({
  comments,
  onComments,
  words,
  disabled = false,
  className,
  children,
}: LayerProps) {
  const bounds = useRef<HTMLDivElement>(null);
  const [writing, setWriting] = useState<Comments["writing"]>(null);
  const state = { comments, writing };
  const send = (event: CommentEvent) => {
    const next = commented(state, event);
    if (next.comments !== comments) onComments([...next.comments]);
    setWriting(next.writing);
  };
  return (
    <LayerContext value={{ state, send, words, disabled, bounds }}>
      <div ref={bounds} className={className} data-slot="comment-layer">
        {children}
      </div>
    </LayerContext>
  );
}

const percent = (fraction: number) => `${String(fraction * 100)}%`;

// A pin's tip is its bottom-left corner, so the pin stands above and right of its spot.
const at = ({ x, y }: CommentPoint): CSSProperties => ({
  left: percent(x),
  top: percent(y),
});

// Keyboard has no spot to point at; its comment goes at the area's top-right.
const KEYBOARD_SPOT: CommentPoint = { x: 0.92, y: 0.08 };

const BOX_GAP = 8;

const clamp = (value: number) => Math.min(1, Math.max(0, value));

type AreaProps = {
  /** What a comment here is on, such as a card's key. */
  target: string;
  /** The area's name as the person reads it, such as a card's title. */
  label: string;
  className?: string;
  children: ReactNode;
};

export function CommentArea({ target, label, className, children }: AreaProps) {
  const { state, send, words, disabled, bounds } = useLayer();
  const area = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [boxLeft, setBoxLeft] = useState(0);
  const pins = pinsOn(state, target);
  const writing = state.writing?.target === target ? state.writing : null;

  // The box opens below its pin and stays inside the layer, moving left where the right has no room.
  useLayoutEffect(() => {
    const element = area.current;
    const opened = box.current;
    if (writing === null || element === null || opened === null) return;
    const own = element.getBoundingClientRect();
    const outer = (bounds.current ?? document.body).getBoundingClientRect();
    const spot = own.left + writing.at.x * own.width;
    const width = opened.offsetWidth;
    const left = Math.max(outer.left, Math.min(spot, outer.right - width));
    setBoxLeft(left - own.left);
  }, [writing, bounds]);

  const point = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    const own = event.currentTarget.getBoundingClientRect();
    setCursor({ x: event.clientX - own.left, y: event.clientY - own.top });
  };

  const place = (event: MouseEvent<HTMLButtonElement>) => {
    const own = event.currentTarget.getBoundingClientRect();
    // A click from the keyboard has no pointer, and detail 0.
    const spot =
      event.detail === 0
        ? KEYBOARD_SPOT
        : {
            x: clamp((event.clientX - own.left) / own.width),
            y: clamp((event.clientY - own.top) / own.height),
          };
    send({ kind: "place", id: crypto.randomUUID(), target, label, at: spot });
  };

  return (
    <div
      ref={area}
      className={[styles.area, className].filter(Boolean).join(" ")}
      data-slot="comment-area"
      data-pointed={cursor !== null ? "" : undefined}
      data-writing={writing !== null ? "" : undefined}
    >
      {children}
      {!disabled && (
        <button
          type="button"
          className={styles.surface}
          aria-label={words.commentOn(label)}
          onPointerMove={point}
          onPointerLeave={() => setCursor(null)}
          onClick={place}
        />
      )}
      {cursor !== null && (
        <span
          className={styles.spot}
          style={{ left: cursor.x, top: cursor.y }}
          aria-hidden="true"
        >
          <CommentPin state="placing" label="" />
        </span>
      )}
      {pins.map((pin) => (
        <span key={pin.id} className={styles.spot} style={at(pin.at)}>
          {pin.state === "new" ? (
            <CommentPin state="new" label={words.commentOn(label)} />
          ) : (
            <CommentPin
              state={pin.state}
              number={pin.number}
              label={words.pin(pin.number, label)}
              {...(disabled
                ? {}
                : { onClick: () => send({ kind: "open", id: pin.id }) })}
            />
          )}
        </span>
      ))}
      {writing !== null && !disabled && (
        <div
          // A new pin gets a new box, so its field takes the focus.
          key={writing.id}
          ref={box}
          className={styles.box}
          style={{
            left: boxLeft,
            top: `calc(${percent(writing.at.y)} + ${String(BOX_GAP)}px)`,
          }}
        >
          <CommentBox
            value={writing.words}
            onChange={(words) => send({ kind: "type", words })}
            onSave={() => send({ kind: "save" })}
            onCancel={() => send({ kind: "cancel" })}
            label={words.commentOn(label)}
            save={words.comment}
            cancel={words.cancel}
          />
        </div>
      )}
    </div>
  );
}
