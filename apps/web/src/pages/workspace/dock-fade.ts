import styles from "./dock-fade.module.css";

/**
 * The fade into the room's prompt box at a scroller's foot, one for every page in the room. Add it
 * to the scroller; dock-fade.module.css lists what tunes it. The fade stands inside the scroller,
 * held to its foot, so its scroll bar runs on beside it. A scroller that leaves room below its
 * content gives it as `--dock-fade-clearance`.
 */
export const dockFade = styles.scroller;
