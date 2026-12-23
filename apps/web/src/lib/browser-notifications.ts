import { place, type Target } from "@corbits-builder/schemas/notifications";

/** Whether a page can notify the person in this browser; "unasked" until they answer its question. */
export type BrowserNotifies = "allowed" | "unasked" | "blocked" | "unsupported";

const NOTIFIES: Record<NotificationPermission, BrowserNotifies> = {
  granted: "allowed",
  default: "unasked",
  denied: "blocked",
};

export function browserNotifies(): BrowserNotifies {
  // Safari on iPhone has no Notification. Chrome on Android has one that a page may not make.
  if (
    typeof Notification === "undefined" ||
    /Android.*Chrome/.test(navigator.userAgent)
  )
    return "unsupported";
  return NOTIFIES[Notification.permission];
}

/** The browser's notifications as a place for notices. */
export function browserPlace(open: (projectId: string) => void): Target {
  return place(
    "browser",
    ({ id, projectId, title, body }) => {
      if (browserNotifies() !== "allowed") return;
      // The tag makes a reload replace the same notice rather than stack a second one.
      const shown = new Notification(title, { body, tag: id });
      shown.addEventListener("click", () => {
        window.focus();
        open(projectId);
        shown.close();
      });
      return () => shown.close();
    },
    () => document.hasFocus(),
  );
}
