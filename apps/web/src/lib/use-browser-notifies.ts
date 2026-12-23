import { useEffect, useState } from "react";
import { browserNotifies } from "./browser-notifications.ts";

/** Whether this browser can notify now, also after the person changes it in the browser's own settings. */
export function useBrowserNotifies() {
  const [notifies, setNotifies] = useState(browserNotifies);
  useEffect(() => {
    const left = new AbortController();
    const { signal } = left;
    const read = () => setNotifies(browserNotifies());
    window.addEventListener("focus", read, { signal });
    void (async () => {
      try {
        const status = await navigator.permissions.query({
          name: "notifications",
        });
        status.addEventListener("change", read, { signal });
      } catch {
        // A browser without this event: coming back to the page is enough.
      }
    })();
    return () => left.abort();
  }, []);
  /** Asks the person to allow notifications; the browser does so only from a click. */
  const ask = async () => {
    await Notification.requestPermission();
    const answer = browserNotifies();
    setNotifies(answer);
    return answer;
  };
  return { notifies, ask };
}
