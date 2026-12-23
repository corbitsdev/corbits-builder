import {
  DEFAULT_NOTIFICATIONS,
  type NotificationChoice,
  type NotificationPreferences,
} from "@corbits-builder/schemas/notifications";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import type { BrowserNotifies } from "../../../lib/browser-notifications.ts";
import { desktopBridge } from "../../../lib/desktop-bridge.ts";
import {
  useStoredPreference,
  writeStoredPreference,
} from "../../../lib/stored-preference.ts";
import { useBrowserNotifies } from "../../../lib/use-browser-notifies.ts";
import { preferencesQuery } from "../../../queries/preferences.ts";
import { usePreferencesSave } from "../../../queries/preferences-save.ts";

/** Whether this browser or app has put the offer away. */
const OFFER_AWAY_KEY = "builder-notification-offer-away";

function putOfferAway(): void {
  writeStoredPreference(OFFER_AWAY_KEY, "yes");
}

/** Builder's one offer to notify the person, with what each answer does. */
export type NotificationOffer = {
  /** The Mac app notifies already and macOS has yet to allow it; a browser starts at never. */
  place: "browser" | "mac";
  /** Whether they would hear of a finished project too, or only when it needs them. */
  whenDone: boolean;
  onAccept: () => void;
  onDecline: () => void;
};

/** When Builder would notify a person who accepts in this browser; a yes gives it the app's start. */
export function browserChoice({
  browser,
}: NotificationPreferences): NotificationChoice {
  return browser === "never" ? DEFAULT_NOTIFICATIONS.computer : browser;
}

/** Asks the browser. A question the person closes is no answer, so the offer stays. */
export async function acceptInBrowser(does: {
  ask: () => Promise<BrowserNotifies>;
  save: () => void;
  putAway: () => void;
}): Promise<void> {
  const answer = await does.ask();
  if (answer === "unasked") return;
  does.putAway();
  if (answer === "allowed") does.save();
}

/** The offer, or null once put away and where there is nothing to allow. */
export function useNotificationOffer(): NotificationOffer | null {
  const away = useStoredPreference(OFFER_AWAY_KEY, String, "") !== "";
  const { data: preferences } = useQuery({
    ...preferencesQuery,
    enabled: !away,
  });
  const browser = useBrowserNotifies();
  const { saveError, update } = usePreferencesSave();
  const tryNotification = desktopBridge?.tryNotification;
  const chosen = preferences?.value.notifications ?? DEFAULT_NOTIFICATIONS;
  const offered =
    !away &&
    preferences !== undefined &&
    (desktopBridge === undefined
      ? browser.notifies === "unasked"
      : tryNotification !== undefined && chosen.computer !== "never");

  useEffect(() => {
    if (saveError !== null) toast.error(saveError);
  }, [saveError]);

  if (!offered) return null;
  if (tryNotification !== undefined)
    return {
      place: "mac",
      whenDone: chosen.computer === "finished",
      onAccept: () => {
        putOfferAway();
        tryNotification();
      },
      onDecline: putOfferAway,
    };
  const choice = browserChoice(chosen);
  return {
    place: "browser",
    whenDone: choice === "finished",
    onAccept: () =>
      void acceptInBrowser({
        ask: browser.ask,
        save: () => update({ notifications: { ...chosen, browser: choice } }),
        putAway: putOfferAway,
      }),
    onDecline: putOfferAway,
  };
}
