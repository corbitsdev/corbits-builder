import {
  createContext,
  useContext,
  useEffect,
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
  writingOn,
  type CommentEvent,
  type CommentPoint,
  type Comments,
} from "./comments.ts";
import styles from "./comment-layer.module.css";

/**
 * Comments on any part of a screen, as the hi-fi flow draws them. A CommentLayer shows the
 * comments its parent keeps; each CommentArea inside it is a part that takes them. Over an area
 * the cursor becomes the white pin with a +, and its tip is the spot a click places the comment on.
 */

/** What the layer says, from the screen's own wording. */
export type CommentWords = {
  /** The name of an area, and of the field its comment is written in, such as "Comment on Rounded corners". */
  commentOn: (label: string) => string;
  /** A placed pin's name, such as "Comment 2 on Rounded corners". */
  pin: (number: number, label: string) => string;
  comment: string;
  cancel: string;
  /** The label of the button that deletes a placed comment, such as "Delete". */
  remove: string;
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
  /**
   * The comments and the one being written. Both belong to the parent, so unsaved words survive
   * the layer unmounting and clear when the parent resets.
   */
  value: Comments;
  onChange?: (value: Comments) => void;
  words: CommentWords;
  /** Nothing takes a comment, as while an answer is on its way. */
  disabled?: boolean;
  children: ReactNode;
};

export function CommentLayer({
  value,
  onChange,
  words,
  disabled = false,
  children,
}: LayerProps) {
  const bounds = useRef<HTMLDivElement>(null);
  const send = (event: CommentEvent) => onChange?.(commented(value, event));
  return (
    <LayerContext value={{ state: value, send, words, disabled, bounds }}>
      <div ref={bounds} data-slot="comment-layer">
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
  children: ReactNode;
};

export function CommentArea({ target, label, children }: AreaProps) {
  const { state, send, words, disabled, bounds } = useLayer();
  const area = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLButtonElement>(null);
  const spots = useRef(new Map<string, HTMLSpanElement>());
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [boxLeft, setBoxLeft] = useState(0);
  const [room, setRoom] = useState<number | undefined>(undefined);
  // How far the box's bottom edge is above its spot when the box opens above its pin; null when
  // it opens below.
  const [lift, setLift] = useState<number | null>(null);
  const [resized, setResized] = useState(0);
  const pins = pinsOn(state, target);
  const writing = writingOn(state, target);
  let shown: string | null = null;
  if (writing !== null && !disabled) shown = writing.id;
  const shownBefore = useRef(shown);

  // The surface goes away while disabled, taking its pointerleave with it, so the cursor is cleared
  // here instead; otherwise it would come back at a stale spot once comments are taken again.
  if (disabled && cursor !== null) setCursor(null);
  let pointed: "" | undefined;
  if (cursor !== null && !disabled) pointed = "";

  // The box opens below its pin and is clamped to the layer, not the window, since the layer is the
  // surface the screen draws on: no wider than the layer, and shifted left when the right side has
  // no room. A change of width measures the box again, so its left edge matches its new width.
  // A spot too near the layer's bottom edge opens the box above its pin, when it fits there.
  const spotX = writing?.at.x ?? null;
  const spotY = writing?.at.y ?? null;
  const writingId = writing?.id ?? null;
  useLayoutEffect(() => {
    const element = area.current;
    const opened = box.current;
    const layer = bounds.current;
    if (
      spotX === null ||
      spotY === null ||
      element === null ||
      opened === null ||
      layer === null
    )
      return;
    const own = element.getBoundingClientRect();
    const outer = layer.getBoundingClientRect();
    setRoom(outer.width);
    const spot = own.left + spotX * own.width;
    const width = Math.min(opened.offsetWidth, outer.width);
    const left = Math.max(outer.left, Math.min(spot, outer.right - width));
    setBoxLeft(left - own.left);
    const tip = own.top + spotY * own.height;
    const height = opened.offsetHeight;
    let pin = 0;
    if (writingId !== null)
      pin = spots.current.get(writingId)?.offsetHeight ?? 0;
    const fitsBelow = tip + BOX_GAP + height <= outer.bottom;
    const fitsAbove = tip - pin - BOX_GAP - height >= outer.top;
    setLift(!fitsBelow && fitsAbove ? pin + BOX_GAP : null);
  }, [spotX, spotY, writingId, bounds, room, resized]);

  // A pane that is resized while the box is open moves the layer's edges, so measure it again.
  const open = shown !== null;
  useEffect(() => {
    const element = area.current;
    const layer = bounds.current;
    if (!open || element === null || layer === null) return;
    const observer = new ResizeObserver(() => setResized((count) => count + 1));
    observer.observe(layer);
    observer.observe(element);
    return () => observer.disconnect();
  }, [open, bounds]);

  // Closing the box takes away the field that had focus. Focus goes back to the pin that opened
  // it, or to the area once that pin is gone, so Tab picks up here and not at the top of the page.
  // A box the person just opened is scrolled into view, since its field takes focus without
  // scrolling; one that was already open when the screen mounted leaves the page where it is.
  useEffect(() => {
    const closed = shownBefore.current;
    shownBefore.current = shown;
    if (shown !== null && shown !== closed)
      box.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (closed === null || shown !== null) return;
    if (document.activeElement !== document.body) return;
    const pin = spots.current.get(closed)?.firstElementChild;
    let next: HTMLElement | null = surface.current;
    if (pin instanceof HTMLElement) next = pin;
    next?.focus({ preventScroll: true });
  }, [shown]);

  const point = (event: PointerEvent) => {
    // Touch can't hover, so it never moves the pin; a mouse and a pen do.
    if (event.pointerType === "touch") return;
    const own = event.currentTarget.getBoundingClientRect();
    setCursor({ x: event.clientX - own.left, y: event.clientY - own.top });
  };

  const place = (event: MouseEvent<HTMLButtonElement>) => {
    const own = event.currentTarget.getBoundingClientRect();
    // A click from the keyboard has no pointer, and detail 0. An area with no width or height has
    // no spot to work out either, and dividing by its size would give a point the draft rejects.
    const sized = own.width > 0 && own.height > 0;
    const spot =
      event.detail === 0 || !sized
        ? KEYBOARD_SPOT
        : {
            x: clamp((event.clientX - own.left) / own.width),
            y: clamp((event.clientY - own.top) / own.height),
          };
    send({
      kind: "place",
      pin: { id: crypto.randomUUID(), target, label, at: spot },
    });
  };

  return (
    <div
      ref={area}
      className={styles.area}
      data-slot="comment-area"
      data-pointed={pointed}
      data-writing={writing !== null ? "" : undefined}
    >
      {children}
      {!disabled && (
        <button
          ref={surface}
          type="button"
          className={styles.surface}
          aria-label={words.commentOn(label)}
          onPointerMove={point}
          onPointerLeave={() => setCursor(null)}
          onClick={place}
        />
      )}
      {pointed !== undefined && cursor !== null && (
        <span
          className={styles.spot}
          style={{ left: cursor.x, top: cursor.y }}
          aria-hidden="true"
        >
          <CommentPin state="placing" label="" />
        </span>
      )}
      {pins.map((pin) => (
        <span
          key={pin.id}
          ref={(node) => {
            if (node === null) return;
            spots.current.set(pin.id, node);
            return () => {
              spots.current.delete(pin.id);
            };
          }}
          className={styles.spot}
          style={at(pin.at)}
        >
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
            top:
              lift === null
                ? `calc(${percent(writing.at.y)} + ${String(BOX_GAP)}px)`
                : `calc(${percent(writing.at.y)} - ${String(lift)}px)`,
            ...(lift !== null && { transform: "translateY(-100%)" }),
            maxWidth: room,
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
            {...(writing.placed && {
              remove: words.remove,
              onRemove: () => send({ kind: "remove", id: writing.id }),
            })}
          />
        </div>
      )}
    </div>
  );
}
