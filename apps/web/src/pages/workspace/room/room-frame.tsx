import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button as UiButton } from "@corbits/react-ui";
import { wording } from "../../../config.ts";
import styles from "./room-frame.module.css";
import { uiIcon } from "../../../components/primitives.tsx";

export function handleModalKeyDown(
  event: Pick<
    KeyboardEvent<HTMLDivElement>,
    "key" | "defaultPrevented" | "preventDefault" | "stopPropagation"
  >,
  onDismissModal: (() => void) | undefined,
): void {
  if (
    onDismissModal === undefined ||
    event.key !== "Escape" ||
    event.defaultPrevented
  )
    return;
  event.preventDefault();
  event.stopPropagation();
  onDismissModal();
}

export type RoomFrameProps = {
  /** The sidebar, open or closed, its title in the window's top left corner. */
  sidebar: ReactNode;
  /** A row of actions at the main pane's top right; none unless a screen puts one there. */
  actions?: ReactNode;
  /** An optional docked right rail (3rd column at >= 90rem; bottom sheet above composer below). */
  rail?: ReactNode;
  /** An optional centered popup dialog over a dimmed backdrop, separate from the rail. */
  modal?: ReactNode;
  /** Accessible label for the active modal dialog. */
  modalTitle?: string | undefined;
  /** Host-level escape hatch to dismiss the active modal via close button or Escape key. */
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
  const modalDialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!hasModal) return;
    const dialog = modalDialogRef.current;
    if (dialog === null || dialog.contains(document.activeElement)) return;
    dialog.focus();
  }, [hasModal]);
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
            ref={modalDialogRef}
            tabIndex={-1}
            className={styles.modalDialog}
            role="dialog"
            aria-modal="true"
            aria-label={modalTitle ?? wording.room.modalFallbackTitle}
            data-slot="room-modal"
            onKeyDown={(event) => handleModalKeyDown(event, onDismissModal)}
          >
            {onDismissModal === undefined ? null : (
              <UiButton
                type="button"
                size="icon"
                variant="ghost"
                className={styles.modalClose}
                data-slot="room-modal-close"
                aria-label={wording.action.close}
                title={wording.action.closeHint}
                onClick={onDismissModal}
              >
                <X style={uiIcon} aria-hidden="true" />
              </UiButton>
            )}
            <div className={styles.modalBody}>{modal}</div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
