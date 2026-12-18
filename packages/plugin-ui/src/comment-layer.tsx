import {
  createContext,
  useCallback,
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

export type CommentWords = {
  /** Names both the area and its comment field. */
  commentOn: (label: string) => string;
  pin: (number: number, label: string) => string;
  comment: string;
  cancel: string;
  remove: string;
};

type Layer = {
  state: Comments;
  send: (event: CommentEvent) => void;
  words: CommentWords;
  disabled: boolean;
  bounds: RefObject<HTMLDivElement | null>;
};

type LayerProps = {
  /**
   * The parent owns the comments. So unsaved words survive an unmount of the layer and clear when
   * the parent resets.
   */
  value: Comments;
  onChange?: (value: Comments) => void;
  words: CommentWords;
  disabled?: boolean;
  children: ReactNode;
};

type AreaProps = {
  target: string;
  label: string;
  /** What the pins sit on; without it, they lie over whatever the parent places the area on. */
  children?: ReactNode;
};

export type ScreenshotPinsProps = Omit<LayerProps, "children"> & AreaProps;

const LayerContext = createContext<Layer | null>(null);

// A keyboard press has no spot, so its comment goes at the top-right of the area.
const KEYBOARD_SPOT: CommentPoint = { x: 0.92, y: 0.08 };

const BOX_GAP = 8;

function useLayer(): Layer {
  const layer = useContext(LayerContext);
  if (layer === null)
    throw new Error("A CommentArea needs a CommentLayer around it.");
  return layer;
}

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

const at = ({ x, y }: CommentPoint): CSSProperties => ({
  left: percent(x),
  top: percent(y),
});

const clamp = (value: number) => Math.min(1, Math.max(0, value));

function applyBoxPlacement({
  element,
  opened,
  layer,
  spots,
  spotX,
  spotY,
  writingId,
}: {
  element: HTMLDivElement;
  opened: HTMLDivElement;
  layer: HTMLDivElement;
  spots: ReadonlyMap<string, HTMLSpanElement>;
  spotX: number;
  spotY: number;
  writingId: string | null;
}) {
  const own = element.getBoundingClientRect();
  const outer = layer.getBoundingClientRect();
  opened.style.setProperty("max-width", `${String(outer.width)}px`);
  const spot = own.left + spotX * own.width;
  const width = Math.min(opened.offsetWidth, outer.width);
  const left = Math.max(outer.left, Math.min(spot, outer.right - width));
  opened.style.setProperty("left", `${String(left - own.left)}px`);
  const tip = own.top + spotY * own.height;
  const height = opened.offsetHeight;
  const pin =
    writingId !== null ? (spots.get(writingId)?.offsetHeight ?? 0) : 0;
  const fitsBelow = tip + BOX_GAP + height <= outer.bottom;
  const fitsAbove = tip - pin - BOX_GAP - height >= outer.top;
  const lift = !fitsBelow && fitsAbove ? pin + BOX_GAP : null;
  opened.style.setProperty(
    "top",
    lift === null
      ? `calc(${percent(spotY)} + ${String(BOX_GAP)}px)`
      : `calc(${percent(spotY)} - ${String(lift)}px)`,
  );
  opened.style.setProperty(
    "transform",
    lift !== null ? "translateY(-100%)" : "",
  );
}

function useBoxPlacement({
  area,
  box,
  bounds,
  spots,
  writing,
  open,
}: {
  area: RefObject<HTMLDivElement | null>;
  box: RefObject<HTMLDivElement | null>;
  bounds: RefObject<HTMLDivElement | null>;
  spots: RefObject<Map<string, HTMLSpanElement>>;
  writing: ReturnType<typeof writingOn>;
  open: boolean;
}) {
  // The box opens below its pin and is clamped to the layer, not the window, since the layer is the
  // surface the screen draws on: no wider than the layer, and shifted left when the right side has
  // no room. A spot too near the layer's bottom edge opens the box above its pin, when it fits.
  const spotX = writing?.at.x ?? null;
  const spotY = writing?.at.y ?? null;
  const writingId = writing?.id ?? null;
  useLayoutEffect(() => {
    const measure = () => {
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
      applyBoxPlacement({
        element,
        opened,
        layer,
        spots: spots.current,
        spotX,
        spotY,
        writingId,
      });
    };
    measure();
    const element = area.current;
    const layer = bounds.current;
    if (!open || element === null || layer === null) return;
    // A pane resize while the box is open moves the edges of the layer, so the box is measured again.
    const observer = new ResizeObserver(measure);
    observer.observe(layer);
    observer.observe(element);
    return () => observer.disconnect();
  }, [spotX, spotY, writingId, open, bounds, area, box, spots]);
}

function useFocusReturn(
  shown: string | null,
  box: RefObject<HTMLDivElement | null>,
  spots: RefObject<Map<string, HTMLSpanElement>>,
  surface: RefObject<HTMLButtonElement | null>,
) {
  const shownBefore = useRef(shown);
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
    const next = pin instanceof HTMLElement ? pin : surface.current;
    next?.focus({ preventScroll: true });
  }, [shown, box, spots, surface]);
}

function CommentPins({
  pins,
  label,
  words,
  disabled,
  spots,
  send,
}: {
  pins: ReturnType<typeof pinsOn>;
  label: string;
  words: CommentWords;
  disabled: boolean;
  spots: RefObject<Map<string, HTMLSpanElement>>;
  send: (event: CommentEvent) => void;
}) {
  return pins.map((pin) => (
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
  ));
}

function OpenCommentBox({
  writing,
  boxRef,
  label,
  words,
  send,
}: {
  writing: NonNullable<ReturnType<typeof writingOn>>;
  boxRef: RefObject<HTMLDivElement | null>;
  label: string;
  words: CommentWords;
  send: (event: CommentEvent) => void;
}) {
  return (
    <div
      // A new pin gets a new box, so its field takes the focus.
      key={writing.id}
      ref={boxRef}
      className={styles.box}
    >
      <CommentBox
        value={writing.words}
        onChange={(text) => send({ kind: "type", words: text })}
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
  );
}

function spotFromClick(event: MouseEvent<HTMLButtonElement>): CommentPoint {
  const own = event.currentTarget.getBoundingClientRect();
  // A click from the keyboard has no pointer, and detail 0. An area with no width or height has
  // no spot to work out either, and dividing by its size would give a point the draft rejects.
  if (event.detail === 0 || own.width <= 0 || own.height <= 0)
    return KEYBOARD_SPOT;
  return {
    x: clamp((event.clientX - own.left) / own.width),
    y: clamp((event.clientY - own.top) / own.height),
  };
}

export function CommentArea({ target, label, children }: AreaProps) {
  const { state, send, words, disabled, bounds } = useLayer();
  const area = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLButtonElement>(null);
  const spots = useRef(new Map<string, HTMLSpanElement>());
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const pins = pinsOn(state, target);
  const writing = writingOn(state, target);
  const shown = writing !== null && !disabled ? writing.id : null;
  const activeCursor = disabled ? null : cursor;
  const pointed = activeCursor !== null ? "" : undefined;
  useBoxPlacement({ area, box, bounds, spots, writing, open: shown !== null });
  useFocusReturn(shown, box, spots, surface);

  const attachSurface = useCallback((node: HTMLButtonElement | null) => {
    surface.current = node;
    if (node === null) return;
    // The surface unmounts while disabled and takes its pointerleave with it. Clearing the cursor
    // on unmount stops it from coming back at a stale spot if commenting re-enables.
    return () => {
      surface.current = null;
      setCursor(null);
    };
  }, []);

  const point = (event: PointerEvent) => {
    // Touch can't hover, so it never moves the pin; a mouse and a pen do.
    if (event.pointerType === "touch") return;
    const own = event.currentTarget.getBoundingClientRect();
    setCursor({ x: event.clientX - own.left, y: event.clientY - own.top });
  };

  const place = (event: MouseEvent<HTMLButtonElement>) =>
    send({
      kind: "place",
      pin: {
        id: crypto.randomUUID(),
        target,
        label,
        at: spotFromClick(event),
      },
    });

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
          ref={attachSurface}
          type="button"
          className={styles.surface}
          aria-label={words.commentOn(label)}
          onPointerMove={point}
          onPointerLeave={() => setCursor(null)}
          onClick={place}
        />
      )}
      {activeCursor !== null && (
        <span
          className={styles.spot}
          style={{ left: activeCursor.x, top: activeCursor.y }}
          aria-hidden="true"
        >
          <CommentPin state="placing" label="" />
        </span>
      )}
      <CommentPins
        pins={pins}
        label={label}
        words={words}
        disabled={disabled}
        spots={spots}
        send={send}
      />
      {writing !== null && !disabled && (
        <OpenCommentBox
          writing={writing}
          boxRef={box}
          label={label}
          words={words}
          send={send}
        />
      )}
    </div>
  );
}

export function ScreenshotPins({
  target,
  label,
  children,
  ...layer
}: ScreenshotPinsProps) {
  return (
    <CommentLayer {...layer}>
      <CommentArea target={target} label={label}>
        {children}
      </CommentArea>
    </CommentLayer>
  );
}
