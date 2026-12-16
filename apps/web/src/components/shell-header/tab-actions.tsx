import {
  createContext,
  useContext,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Ellipsis } from "lucide-react";
import { Button } from "@corbits/react-ui";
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
  sideOffset: (44 - 22) / 2 + 4,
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
 * would otherwise swallow them.
 */
function MoreButton(props: ComponentProps<typeof Button>) {
  return (
    <Tooltip label={wording.shell.projectActions} side="bottom">
      <Button
        {...props}
        type="button"
        variant="ghost"
        size="icon"
        className={styles.more}
        aria-label={wording.shell.projectActions}
      >
        <Ellipsis aria-hidden="true" />
      </Button>
    </Tooltip>
  );
}
