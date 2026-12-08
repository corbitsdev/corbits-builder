import { Star } from "lucide-react";
import type { Axis, Position } from "./schema.ts";
import { AestheticSlider } from "./slider.tsx";
import styles from "./step.module.css";

type Props<Id extends string> = {
  title: string;
  suggestion: string;
  axes: readonly Axis<Id>[];
  value: Readonly<Record<Id, Position>>;
  onChange?: (value: Record<Id, Position>) => void;
  disabled?: boolean;
};

/**
 * The aesthetic step: a title, the suggestion the starting points came from and a card for each
 * slider. `value` holds a stop for every axis, so whoever places the step starts it from
 * `startingValue(axes)` and holds the whole answer even when the person moves nothing.
 */
export function AestheticStep<Id extends string>({
  title,
  suggestion,
  axes,
  value,
  onChange,
  disabled = false,
}: Props<Id>) {
  const move = (id: Id, position: Position) =>
    onChange?.({ ...value, [id]: position });

  return (
    <section className={styles.step} data-slot="aesthetic-step">
      <div className={styles.heading}>
        <h3 className={styles.title}>{title}</h3>
        <p className={styles.suggestion}>
          <Star size={12} color="var(--wb-action)" aria-hidden />
          {suggestion}
        </p>
      </div>
      <div className={styles.sliders}>
        {axes.map((axis) => (
          <AestheticSlider
            key={axis.id}
            label={axis.label}
            left={axis.left}
            right={axis.right}
            captions={axis.captions}
            position={value[axis.id]}
            onMove={(position) => move(axis.id, position)}
            disabled={disabled}
          />
        ))}
      </div>
    </section>
  );
}
