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
};

// The button stands centred in the 44px header, so this drops the menu just under the hairline.
const PLACEMENT: TabMenuPlacement = {
  side: "bottom",
  align: "end",
  sideOffset: (44 - 18) / 2 + 4,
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
 * would otherwise swallow them. The tooltip names a closed button: it stays away while the menu is
 * open, and once the button is pressed it waits for the pointer or focus to leave, so the menu
 * handing focus back on close doesn't raise it.
 */
function MoreButton(props: ComponentProps<"button">) {
  const [hint, setHint] = useState(false);
  const [pressed, setPressed] = useState(false);
  const open =
    props["aria-expanded"] === true || props["aria-expanded"] === "true";
  const press = () => {
    setPressed(true);
    setHint(false);
  };
  const release = () => setPressed(false);
  return (
    <Tooltip
      label={wording.shell.projectActions}
      side="bottom"
      open={hint && !open && !pressed}
      onOpenChange={setHint}
    >
      <button
        {...props}
        type="button"
        className={styles.tabButton}
        aria-label={wording.shell.projectActions}
        onPointerDown={(event) => {
          press();
          props.onPointerDown?.(event);
        }}
        onKeyDown={(event) => {
          if (["Enter", " ", "ArrowDown"].includes(event.key)) press();
          props.onKeyDown?.(event);
        }}
        onPointerLeave={(event) => {
          release();
          props.onPointerLeave?.(event);
        }}
        onBlur={(event) => {
          if (!open) release();
          props.onBlur?.(event);
        }}
      >
        <Ellipsis aria-hidden="true" />
      </button>
    </Tooltip>
  );
}
