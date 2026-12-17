import type { ComponentProps, ReactNode } from "react";
import { Button } from "@corbits/react-ui";
import { ArrowLeft } from "lucide-react";
import { dockFade } from "@corbits-builder/plugin-ui/dock-fade";
import styles from "./step-frame.module.css";

/**
 * A designer step that fills the room's page: a frame that holds still, and a stage inside it that
 * scrolls. The frame carries `back`, so a `StepBack` stays in the page's top corner while the stage
 * scrolls, and the stage sets `--step-top`, its own top padding, which a `StepHeading` reads to
 * centre its eyebrow on the corner buttons. A screen lays out what scrolls with `stageClassName`,
 * minding not to set the stage's top padding, and gives the room below it as
 * `--dock-fade-clearance` rather than bottom padding: the stage fades into the prompt box at its
 * foot.
 */
export function StepFrame({
  back,
  className,
  stageClassName,
  children,
  ...section
}: {
  /** The step's `StepBack`, when there is a step to go back to. */
  back?: ReactNode;
  className?: string | undefined;
  stageClassName?: string | undefined;
  children: ReactNode;
} & Omit<ComponentProps<"section">, "className" | "children">) {
  return (
    <section
      {...section}
      className={[styles.frame, className].filter(Boolean).join(" ")}
    >
      {back}
      <div
        className={[styles.stage, dockFade.scroller, stageClassName]
          .filter(Boolean)
          .join(" ")}
        data-slot="step-stage"
      >
        {children}
      </div>
    </section>
  );
}

/** A step's heading: a quiet eyebrow, its title, and a line on what to do, centred. */
export function StepHeading({
  eyebrow,
  title,
  intro,
}: {
  eyebrow: string;
  title: string;
  intro?: string | undefined;
}) {
  return (
    <header className={styles.heading} data-slot="step-heading">
      <p className={styles.eyebrow}>{eyebrow}</p>
      <h2 className={styles.title}>{title}</h2>
      {intro === undefined ? null : <p className={styles.intro}>{intro}</p>}
    </header>
  );
}

/**
 * The way back to the step before, in the page's top left corner: the room's close button's pair,
 * as far in and drawn the same. It belongs in `StepFrame`'s `back`, outside what scrolls.
 */
export function StepBack({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      size="icon"
      variant="outline"
      className={styles.back}
      data-step-back=""
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <ArrowLeft size={16} aria-hidden="true" />
    </Button>
  );
}
