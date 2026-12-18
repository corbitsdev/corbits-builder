import type { ComponentProps } from "react";
import { MenuContent } from "@corbits/react-ui/ui/menu";
import styles from "./menu-panel.module.css";

/**
 * A menu's panel: a raised sheet of the overlay surface, the same for the host's menus and a
 * plugin's.
 */
export function MenuPanel(
  props: Omit<ComponentProps<typeof MenuContent>, "className">,
) {
  return (
    <MenuContent
      {...props}
      className={styles.menuPanel}
      data-slot="menu-panel"
    />
  );
}
