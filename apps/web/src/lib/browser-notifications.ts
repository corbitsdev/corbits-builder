import { place } from "@corbits-builder/schemas/notifications";

/** The browser's notifications as a place for notices. */
export function browserPlace(
  open: (projectId: string) => void,
): ReturnType<typeof place> {
  return place(
    "browser",
    ({ id, projectId, title, body }) => {
      if (
        typeof Notification === "undefined" ||
        Notification.permission !== "granted"
      )
        return undefined;
      // The tag makes a reload replace the same notice rather than stack a second one.
      const shown = new Notification(title, { body, tag: id });
      shown.addEventListener("click", () => {
        window.focus();
        open(projectId);
        shown.close();
      });
      return shown;
    },
    (shown) => shown?.close(),
  );
}
