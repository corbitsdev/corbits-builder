import type { ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@corbits/react-ui/ui/dialog";
import { wording } from "../../../config.ts";
import styles from "./room-frame.module.css";

export type RoomFrameProps = {
  /** The sidebar, open or closed, its title in the window's top left corner. */
  sidebar: ReactNode;
  /** A row of actions at the main pane's top right; none unless a screen puts one there. */
  actions?: ReactNode;
  /** An optional docked right rail (3rd column at >= 90rem; bottom sheet above composer below). */
  rail?: ReactNode;
  /** An optional screen in the app's shared dialog, separate from the rail. */
  modal?: ReactNode;
  /** The dialog's name, read out; the screen in it shows its own title. */
  modalTitle?: string | undefined;
  /** Closes the dialog, by its close mark, Escape or a click outside; without it, it stays. */
  onDismissModal?: (() => void) | undefined;
  /** The main pane's view, which scrolls itself and centres what it holds. */
  children: ReactNode;
};

export function RoomFrame({
  sidebar,
  actions,
  rail,
  modal,
  modalTitle,
  onDismissModal,
  children,
}: RoomFrameProps) {
  const hasActions = actions !== undefined && actions !== null;
  const hasRail = rail !== undefined && rail !== null;
  const hasModal = modal !== undefined && modal !== null;
  const stay = (event: Event) => {
    if (onDismissModal === undefined) event.preventDefault();
  };
  return (
    <div
      className={styles.frame}
      data-slot="room-frame"
      data-rail={hasRail ? "" : undefined}
    >
      <div
        className={styles.main}
        data-slot="room-frame-main"
        data-surface="page"
      >
        {children}
        {hasActions ? (
          <div className={styles.actions} data-slot="room-actions">
            {actions}
          </div>
        ) : null}
      </div>
      {hasRail ? (
        <aside className={styles.rail} data-slot="room-rail">
          {rail}
        </aside>
      ) : null}
      <div className={styles.left}>{sidebar}</div>
      <Dialog
        open={hasModal}
        onOpenChange={(open) => {
          if (!open) onDismissModal?.();
        }}
      >
        {hasModal ? (
          <DialogContent
            className={styles.modal}
            data-width="wide"
            aria-describedby={undefined}
            onEscapeKeyDown={stay}
            onInteractOutside={stay}
          >
            <DialogTitle className={styles.modalTitle}>
              {modalTitle ?? wording.room.modalFallbackTitle}
            </DialogTitle>
            <div className={styles.modalBody} data-slot="room-modal">
              {modal}
            </div>
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
}
