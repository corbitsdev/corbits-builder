import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationPreferences } from "@corbits-builder/schemas/notifications";
import { desktopBridge } from "../../lib/desktop-bridge.ts";
import { humanFault } from "../../lib/human-fault.ts";
import { useBrowserNotifies } from "../../lib/use-browser-notifies.ts";
import { preferencesQuery } from "../../queries/preferences.ts";
import { usePreferencesSave } from "../../queries/preferences-save.ts";
import type { BuilderPreferencesViewProps } from "./preferences.types.ts";

const ON_QUIT_QUERY_KEY = ["desktop", "onQuit"] as const;

/** What Cmd+Q does in the desktop app, once its main process has said; null where it has no such choice. */
function useAfterQuit(): BuilderPreferencesViewProps["afterQuit"] {
  const queryClient = useQueryClient();
  const bridge = desktopBridge?.onQuit;
  const query = useQuery({
    queryKey: ON_QUIT_QUERY_KEY,
    queryFn: async () => (await bridge?.get()) ?? null,
    enabled: bridge !== undefined,
    meta: { persist: false },
  });
  const choice = query.data ?? null;
  if (bridge === undefined || choice === null) return null;
  return {
    choice,
    onChange: (keep) => {
      const next = keep ? "keep" : "quit";
      queryClient.setQueryData(ON_QUIT_QUERY_KEY, next);
      void bridge.set(next);
    },
  };
}

export function useBuilderPreferences(): BuilderPreferencesViewProps {
  const afterQuit = useAfterQuit();
  const browser = useBrowserNotifies();
  const { saveState, saveError, update } = usePreferencesSave();

  const query = useQuery(preferencesQuery);

  const onChangeNotifications = (notifications: NotificationPreferences) => {
    update({ notifications });
    // The browser allows the ask only from a click, and every change is one.
    if (notifications.browser !== "never" && browser.notifies === "unasked")
      void browser.ask();
  };

  return {
    preferences: query.data?.value ?? null,
    fault:
      query.error === null
        ? null
        : humanFault(
            query.error,
            "Your preferences could not be read. Try again.",
          ),
    saveState,
    saveError,
    desktop: desktopBridge !== undefined,
    browserNotifies: browser.notifies,
    afterQuit,
    onRetryRead: () => void query.refetch(),
    onChangePersonality: (personality) => update({ personality }),
    onChangeVerbosity: (verbosity) => update({ verbosity }),
    onChangeTechnicalSpeak: (technicalSpeak) => update({ technicalSpeak }),
    onChangeQuestions: (questions) => update({ questions }),
    onToggleAskBeforeDesign: (askBeforeDesign) => update({ askBeforeDesign }),
    onToggleAskBeforeBuild: (askBeforeBuild) => update({ askBeforeBuild }),
    onChangeNotifications,
    onAskBrowser: () => void browser.ask(),
  };
}
