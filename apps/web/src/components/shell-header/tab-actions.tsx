import {
  createContext,
  useContext,
  useState,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Ellipsis } from "lucide-react";
import { Tooltip } from "@corbits/react-ui/ui/tooltip";
import { wording } from "../../config.ts";
import { MENU_RADIUS } from "../primitives.tsx";
import styles from "./shell-header.module.css";

/**
 * The selected tab's slot for the page's own actions, once the header has drawn it; null while no
 * tab is selected. The page on screen draws into it without the header knowing what the page is.
 */
export const TabActionsSlot = createContext<HTMLElement | null>(null);

/** Where a menu opened from the selected tab's actions opens. */
export type TabMenuPlacement = {
  side: "bottom";
  align: "end";
  sideOffset: number;
  alignOffset: number;
};

// The button stands centred in the 44px header, so this drops the menu just under the hairline.
const PLACEMENT: TabMenuPlacement = {
  side: "bottom",
  align: "end",
  sideOffset: (44 - 18) / 2 + 4,
  // The 14px chevron must sit off the panel's rounded corner yet centre on the 18px button, so the
  // panel's end runs past the button's by the difference.
  alignOffset: -(MENU_RADIUS + 14 / 2 - 18 / 2),
};

/** Draws the page's menu on the selected tab, opened by the tab's own "more" button. */
export function TabActions({
  menu,
}: {
  menu: (trigger: ReactElement, placement: TabMenuPlacement) => ReactNode;
}) {
  const slot = useContext(TabActionsSlot);
  if (slot === null) return null;
  return createPortal(menu(<MoreButton />, PLACEMENT), slot);
}

/**
 * Takes the menu trigger's props and ref and hands them to the button inside the tooltip, which
 * would otherwise swallow them. The tooltip names a closed button: pressing it quiets the tooltip,
 * and it stays quiet after the menu closes, though the menu hands focus back, until the pointer
 * moves over the button again or focus moves on.
 */
function MoreButton(props: ComponentProps<"button">) {
  const [hint, setHint] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const open =
    props["aria-expanded"] === true || props["aria-expanded"] === "true";
  const hush = () => {
    setQuiet(true);
    setHint(false);
  };
  const wake = () => {
    if (open || !quiet) return;
    setQuiet(false);
    // Drop the hint focus raised, so the tooltip waits for the pointer's usual delay.
    setHint(false);
  };
  return (
    <Tooltip
      label={wording.shell.projectActions}
      side="bottom"
      open={hint && !open && !quiet}
      onOpenChange={setHint}
    >
      <button
        {...props}
        type="button"
        className={styles.tabButton}
        aria-label={wording.shell.projectActions}
        onPointerDown={(event) => {
          hush();
          props.onPointerDown?.(event);
        }}
        onKeyDown={(event) => {
          if (["Enter", " ", "ArrowDown"].includes(event.key)) hush();
          props.onKeyDown?.(event);
        }}
        onPointerMove={(event) => {
          wake();
          props.onPointerMove?.(event);
        }}
        onBlur={(event) => {
          wake();
          props.onBlur?.(event);
        }}
      >
        <Ellipsis aria-hidden="true" />
      </button>
    </Tooltip>
  );
}
