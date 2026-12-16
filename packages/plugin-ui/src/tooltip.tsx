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
