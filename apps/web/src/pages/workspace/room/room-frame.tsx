import type { ReactNode } from "react";
import styles from "./room-frame.module.css";

export type RoomFrameProps = {
  /** The sidebar, open or closed, its title in the window's top left corner. */
  sidebar: ReactNode;
  /** A row of actions at the main pane's top right; none unless a screen puts one there. */
  actions?: ReactNode;
  /** An optional docked right rail (3rd column at >= 90rem; bottom sheet above composer below). */
  rail?: ReactNode;
  /** An optional centered popup dialog over a dimmed backdrop, separate from the rail. */
  modal?: ReactNode;
  /** The main pane's view, which scrolls itself and centres what it holds. */
  children: ReactNode;
};

export function RoomFrame({
  sidebar,
  actions,
  rail,
  modal,
  children,
}: RoomFrameProps) {
  const hasActions = actions !== undefined && actions !== null;
  const hasRail = rail !== undefined && rail !== null;
  const hasModal = modal !== undefined && modal !== null;
  return (
    <div
      className={styles.frame}
      data-slot="room-frame"
      data-rail={hasRail ? "" : undefined}
    >
      <div
        className={styles.main}
        data-slot="room-frame-main"
        inert={hasModal || undefined}
      >
        {children}
        {hasActions ? (
          <div className={styles.actions} data-slot="room-actions">
            {actions}
          </div>
        ) : null}
      </div>
      {hasRail ? (
        <aside
          className={styles.rail}
          data-slot="room-rail"
          inert={hasModal || undefined}
        >
          {rail}
        </aside>
      ) : null}
      <div className={styles.left} inert={hasModal || undefined}>
        {sidebar}
      </div>
      {hasModal ? (
        <div className={styles.modalBackdrop} data-slot="room-modal-backdrop">
          <div
            className={styles.modalDialog}
            role="dialog"
            aria-modal="true"
            aria-label="Dialog"
            data-slot="room-modal"
          >
            {modal}
          </div>
        </div>
      ) : null}
    </div>
  );
}
