import styles from "./dock-fade.module.css";

/**
 * The fade into the room's prompt box at a view's foot, one for the host's views and a screen's
 * alike. Add a class to the element that meets the box; dock-fade.module.css lists what tunes it.
 */
export const dockFade = {
  /**
   * For a scroller: the fade stands inside it, held to its foot, so its scroll bar runs on beside
   * the fade. A scroller that leaves room below its content gives it as `--dock-fade-clearance`.
   */
  scroller: styles.scroller,
  /**
   * For a view that stops above the box rather than running behind it, such as a page frame with a
   * scroll bar of its own: the scroller it lies in draws no fade over it.
   */
  clear: styles.clear,
};
