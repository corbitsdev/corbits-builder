import { useEffect, useEffectEvent, useRef, type ReactNode } from "react";
import { SIDEBAR_ID } from "../../lib/sidebar-setting.ts";
import styles from "./sidebar-shell.module.css";

/**
 * One part of the sidebar's surface, sized to what it holds, set off from the one above by a
 * hairline. One that holds a `SidebarScroll` gives way when the parts are taller than the window,
 * and that list scrolls; the rest keep their size.
 */
export function SidebarSurface({
  foot = false,
  children,
}: {
  /** Held to the bottom edge of the sidebar, however little the parts above it hold. */
  foot?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={styles.surface}
      data-slot="sidebar-surface"
      data-foot={foot ? "" : undefined}
    >
      {children}
    </div>
  );
}

/** What scrolls in a part that gives way; anything above it in the part stays put. */
export function SidebarScroll({ children }: { children: ReactNode }) {
  return (
    <div className={styles.scroll} data-slot="sidebar-scroll">
      {children}
    </div>
  );
}

/** The sidebar: a rounded surface of its own beside the page, shown and hidden from the header. */
export function SidebarShell({
  label,
  open,
  drawer,
  onDismiss,
  children,
}: {
  /** What a screen reader calls the sidebar. */
  label: string;
  open: boolean;
  /** The window is too narrow for the sidebar beside the page, so the open sidebar lies over it. */
  drawer: boolean;
  /** Puts the open drawer away. */
  onDismiss: () => void;
  /** The surface's parts, one under another. */
  children: ReactNode;
}) {
  // An open drawer lies over the page, so Escape or a press on the page puts it away, as a dialog's
  // would. Escape is heard before the page's own, which would otherwise close the view beneath.
  const rootRef = useRef<HTMLElement>(null);
  const putAway = useEffectEvent(onDismiss);
  useEffect(() => {
    if (!drawer || !open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      putAway();
    };
    const onPress = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      // A menu opened from the sidebar is drawn outside it but belongs to it, and the header's
      // toggle puts the drawer away itself.
      if (
        rootRef.current?.contains(target) ||
        target.closest(`[role="menu"], [aria-controls="${SIDEBAR_ID}"]`)
      )
        return;
      putAway();
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPress);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPress);
    };
  }, [drawer, open]);
  return (
    <aside
      ref={rootRef}
      id={SIDEBAR_ID}
      className={styles.sidebar}
      data-slot="project-sidebar"
      data-open={open ? "" : undefined}
      data-drawer={drawer ? "" : undefined}
      aria-label={label}
      // Hidden, it waits out its fade, so it is taken out of the tab order and the reading at once.
      inert={!open || undefined}
    >
      <div className={styles.panel}>{children}</div>
    </aside>
  );
}
