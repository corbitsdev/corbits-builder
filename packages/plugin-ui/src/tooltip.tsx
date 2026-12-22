import type { ReactElement } from "react";
import { InfoIcon } from "lucide-react";
import {
  Tooltip as LibraryTooltip,
  type TooltipProps,
} from "@corbits/react-ui/ui/tooltip";
import styles from "./tooltip.module.css";

/**
 * How long the pointer rests on something before its tooltip shows. Long enough that passing over
 * a control never raises one; a tooltip is for the person who has stopped to wonder.
 */
const TOOLTIP_DELAY = 2500;

/** The library's tooltip, waiting {@link TOOLTIP_DELAY} before it shows on hover. */
export function Tooltip(props: TooltipProps) {
  return <LibraryTooltip delay={TOOLTIP_DELAY} {...props} />;
}

/** How long the pointer rests on an info mark before it explains: near at once, as that is its job. */
export const INFO_DELAY = 120;

export type InfoTooltipProps = Omit<TooltipProps, "children"> &
  (
    | {
        /** A trigger of the caller's own. */
        children: ReactElement;
        triggerLabel?: undefined;
      }
    | {
        children?: undefined;
        /** What a screen reader calls the info mark drawn as the trigger. */
        triggerLabel: string;
      }
  );

/**
 * A tooltip on an info mark, which the person points at to read, so it shows near at once. Without
 * a trigger of its own it draws the mark, so every info mark in the app is the same one.
 */
export function InfoTooltip({
  children,
  triggerLabel,
  ...props
}: InfoTooltipProps) {
  const trigger = children ?? (
    <button type="button" className={styles.mark} aria-label={triggerLabel}>
      <InfoIcon aria-hidden="true" />
    </button>
  );
  return (
    <LibraryTooltip delay={INFO_DELAY} {...props}>
      {trigger}
    </LibraryTooltip>
  );
}
