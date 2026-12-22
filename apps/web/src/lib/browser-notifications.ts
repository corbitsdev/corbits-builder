import { place, type Target } from "@corbits-builder/schemas/notifications";

/** The browser's notifications as a place for notices. */
export function browserPlace(open: (projectId: string) => void): Target {
  return place(
    "browser",
    ({ id, projectId, title, body }) => {
      if (
        typeof Notification === "undefined" ||
        Notification.permission !== "granted"
      )
        return;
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
