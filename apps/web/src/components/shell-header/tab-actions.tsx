import {
  createContext,
  useContext,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Ellipsis } from "lucide-react";
import { MenuTooltip } from "../primitives.tsx";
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

const PLACEMENT: TabMenuPlacement = {
  side: "bottom",
  align: "end",
  sideOffset: 4,
};

/** Draws the page's menu on the selected tab, opened by the tab's own "more" button. */
export function TabActions({
  menu,
}: {
  menu: (trigger: ReactElement, placement: TabMenuPlacement) => ReactNode;
}) {
  const slot = useContext(TabActionsSlot);
  if (slot === null) return null;
  return createPortal(
    menu(
      <MenuTooltip label={wording.shell.projectActions} side="bottom">
        <button
          type="button"
          className={styles.tabButton}
          aria-label={wording.shell.projectActions}
        >
          <Ellipsis aria-hidden="true" />
        </button>
      </MenuTooltip>,
      PLACEMENT,
    ),
    slot,
  );
}
