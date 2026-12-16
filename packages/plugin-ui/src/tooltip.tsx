import {
  Tooltip as LibraryTooltip,
  type TooltipProps,
} from "@corbits/react-ui/ui/tooltip";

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
const INFO_DELAY = 120;

/** A tooltip on an info mark, which the person points at to read, so it shows near at once. */
export function InfoTooltip(props: TooltipProps) {
  return <LibraryTooltip delay={INFO_DELAY} {...props} />;
}
