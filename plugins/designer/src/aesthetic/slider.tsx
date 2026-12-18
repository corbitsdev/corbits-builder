import { useRef, useState, type PointerEvent } from "react";
import { BoldWidth } from "@corbits-builder/plugin-ui/choice-segments";
import { STOPS, type Axis, type Position } from "./schema.ts";
import styles from "./slider.module.css";

const WEIGHTS = ["bold", "semibold", "medium", "regular"] as const;

// At least as far as browsers let a touch travel before they decide it is a scroll, so a touch that
// moves this far sideways without a pointercancel is a drag the browser has left to the slider.
const TOUCH_SLOP = 16;

type Props = Pick<Axis, "label" | "left" | "right" | "captions"> & {
  position: Position;
  onMove?: (position: Position) => void;
  disabled?: boolean;
};

// A touch keeps its start point until it is known not to be a scroll, and picks nothing until then.
type Hold = {
  pointer: number;
  unsettled: { x: number; y: number } | null;
};

type Gesture = {
  kind: "press" | "move" | "up" | "cancel";
  pointer: number;
  touch: boolean;
  x: number;
  y: number;
};

export function weights(position: Position) {
  return {
    left: WEIGHTS[position - 1],
    right: WEIGHTS[STOPS.length - position],
  };
}

export function stopAt(offset: number, width: number): Position | undefined {
  if (width <= 0) return undefined;
  const index = Math.floor((offset / width) * STOPS.length);
  return STOPS[Math.min(STOPS.length - 1, Math.max(0, index))];
}

/**
 * A slider disabled mid-drag still lets go of the pointer it held. A touch may turn into a scroll,
 * which the browser ends with a pointercancel. So a touch picks only after it moves far enough
 * sideways or lifts.
 */
export function grip(
  hold: Hold | null,
  gesture: Gesture,
  disabled: boolean,
): { hold: Hold | null; picks: boolean } {
  if (gesture.kind === "press") {
    if (disabled || hold !== null) return { hold, picks: false };
    if (!gesture.touch) {
      return {
        hold: { pointer: gesture.pointer, unsettled: null },
        picks: true,
      };
    }
    const unsettled = { x: gesture.x, y: gesture.y };
    return { hold: { pointer: gesture.pointer, unsettled }, picks: false };
  }
  if (hold === null || gesture.pointer !== hold.pointer) {
    return { hold, picks: false };
  }
  switch (gesture.kind) {
    case "move": {
      if (disabled) return { hold, picks: false };
      if (hold.unsettled === null) return { hold, picks: true };
      const sideways = Math.abs(gesture.x - hold.unsettled.x);
      const upright = Math.abs(gesture.y - hold.unsettled.y);
      if (sideways < TOUCH_SLOP || sideways <= upright) {
        return { hold, picks: false };
      }
      return { hold: { pointer: hold.pointer, unsettled: null }, picks: true };
    }
    case "up":
      return { hold: null, picks: !disabled && hold.unsettled !== null };
    case "cancel":
      return { hold: null, picks: false };
  }
}

function gesture(
  kind: Gesture["kind"],
  event: PointerEvent<HTMLElement>,
): Gesture {
  return {
    kind,
    pointer: event.pointerId,
    touch: event.pointerType === "touch",
    x: event.clientX,
    y: event.clientY,
  };
}

const pointedStop = (event: PointerEvent<HTMLElement>) => {
  const { left, width } = event.currentTarget.getBoundingClientRect();
  return stopAt(event.clientX - left, width);
};

function SliderCaptions({
  captions,
  position,
}: {
  captions: Props["captions"];
  position: Position;
}) {
  return (
    <div className={styles.captions} aria-hidden="true">
      {captions.map((caption, index) => (
        <p
          key={index}
          className={styles.caption}
          data-shown={index === position - 1 ? "" : undefined}
        >
          {caption}
        </p>
      ))}
    </div>
  );
}

function SliderSegments({ position }: { position: Position }) {
  return STOPS.map((stop) => (
    <span
      key={stop}
      className={styles.segment}
      data-chosen={stop === position ? "" : undefined}
    >
      {stop === position && <span className={styles.thumb} />}
    </span>
  ));
}

function SliderSides({
  left,
  right,
  weight,
}: {
  left: string;
  right: string;
  weight: ReturnType<typeof weights>;
}) {
  return (
    <div className={styles.sides}>
      <span data-weight={weight.left}>
        <BoldWidth heaviest="bold">{left}</BoldWidth>
      </span>
      <span data-weight={weight.right}>
        <BoldWidth heaviest="bold">{right}</BoldWidth>
      </span>
    </div>
  );
}

/**
 * The hidden range input serves keyboards and screen readers. The pointer picks the stop itself,
 * because a range input rounds to the nearest end of its scale.
 */
export function AestheticSlider({
  label,
  left,
  right,
  captions,
  position,
  onMove,
  disabled = false,
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [pointer, setPointer] = useState<Hold | null>(null);
  const weight = weights(position);

  const follow = (event: PointerEvent<HTMLElement>, picks: boolean) => {
    if (!picks) return;
    const stop = pointedStop(event);
    if (stop !== undefined && stop !== position) onMove?.(stop);
  };
  const stepPointer = (
    kind: "move" | "up",
    event: PointerEvent<HTMLElement>,
  ) => {
    const next = grip(pointer, gesture(kind, event), disabled);
    setPointer(next.hold);
    follow(event, next.picks);
  };
  const press = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    const next = grip(pointer, gesture("press", event), disabled);
    if (next.hold === pointer) return;
    // The mousedown that follows would move focus off the input, and with it the arrow keys.
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setPointer(next.hold);
    input.current?.focus({ preventScroll: true });
    follow(event, next.picks);
  };
  const cancel = (event: PointerEvent<HTMLElement>) => {
    setPointer(grip(pointer, gesture("cancel", event), disabled).hold);
  };

  return (
    <div
      className={styles.slider}
      data-slot="aesthetic-slider"
      data-disabled={disabled ? "" : undefined}
    >
      <SliderSides left={left} right={right} weight={weight} />
      <div
        className={styles.track}
        data-dragging={pointer === null || disabled ? undefined : ""}
        onPointerDown={press}
        onPointerMove={(event) => stepPointer("move", event)}
        onPointerUp={(event) => stepPointer("up", event)}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
      >
        <input
          ref={input}
          className={styles.input}
          type="range"
          min={1}
          max={STOPS.length}
          value={position}
          aria-label={label}
          aria-valuetext={captions[position - 1]}
          disabled={disabled}
          onChange={(event) => {
            const next = STOPS[event.currentTarget.valueAsNumber - 1];
            if (next !== undefined) onMove?.(next);
          }}
        />
        <SliderSegments position={position} />
      </div>
      <SliderCaptions captions={captions} position={position} />
    </div>
  );
}
