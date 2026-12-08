import { useRef, useState, type PointerEvent } from "react";
import { BoldWidth } from "@corbits-builder/plugin-ui/choice-segments";
import type { Axis, Position } from "./schema.ts";
import styles from "./slider.module.css";

export const STOPS: readonly Position[] = [1, 2, 3, 4];

const WEIGHTS = ["bold", "semibold", "medium", "regular"] as const;

/** Each side label's font weight at a stop. The nearer the slider is to a side, the bolder its label. */
export function weights(position: Position) {
  return {
    left: WEIGHTS[position - 1]!,
    right: WEIGHTS[STOPS.length - position]!,
  };
}

/**
 * The stop whose segment a point on the track is over, measured from the track's left edge. Points
 * past either end take that end's stop.
 */
export function stopAt(offset: number, width: number): Position {
  const index = Math.floor((offset / width) * STOPS.length);
  return STOPS[Math.min(STOPS.length - 1, Math.max(0, index))]!;
}

const pointedStop = (event: PointerEvent<HTMLElement>) => {
  const { left, width } = event.currentTarget.getBoundingClientRect();
  return stopAt(event.clientX - left, width);
};

type Props = Pick<Axis, "label" | "left" | "right" | "captions"> & {
  position: Position;
  onMove?: (position: Position) => void;
  disabled?: boolean;
};

/**
 * A slider between two opposite sides, with four stops and a caption for the one chosen. Keyboards
 * and screen readers use a hidden range input. The pointer picks the stop whose segment it is over,
 * which a range input can't do: it rounds to the nearest end of its scale.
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
  // The pointer holding the slider. A second finger is ignored until the first lets go.
  const [pointer, setPointer] = useState<number | null>(null);
  const weight = weights(position);

  const press = (event: PointerEvent<HTMLElement>) => {
    if (disabled || pointer !== null || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setPointer(event.pointerId);
    input.current?.focus({ preventScroll: true });
    onMove?.(pointedStop(event));
  };
  const drag = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerId !== pointer) return;
    const stop = pointedStop(event);
    if (stop !== position) onMove?.(stop);
  };
  const release = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerId === pointer) setPointer(null);
  };

  return (
    <div
      className={styles.slider}
      data-slot="aesthetic-slider"
      data-disabled={disabled ? "" : undefined}
    >
      <div className={styles.sides}>
        <span data-weight={weight.left}>
          <BoldWidth heaviest="bold">{left}</BoldWidth>
        </span>
        <span data-weight={weight.right}>
          <BoldWidth heaviest="bold">{right}</BoldWidth>
        </span>
      </div>
      <div
        className={styles.track}
        data-dragging={pointer === null ? undefined : ""}
        onPointerDown={press}
        onPointerMove={drag}
        onPointerUp={release}
        onPointerCancel={release}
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
          onChange={(event) =>
            onMove?.(STOPS[event.currentTarget.valueAsNumber - 1]!)
          }
        />
        {STOPS.map((stop) => (
          <span
            key={stop}
            className={styles.segment}
            data-chosen={stop === position ? "" : undefined}
          >
            {stop === position && <span className={styles.thumb} />}
          </span>
        ))}
      </div>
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
    </div>
  );
}
