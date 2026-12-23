import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationPreferences } from "@corbits-builder/schemas/notifications";
import { browserNotifies } from "../../lib/browser-notifications.ts";
import { desktopBridge } from "../../lib/desktop-bridge.ts";
import { humanFault } from "../../lib/human-fault.ts";
import { keys } from "../../queries/keys.ts";
import {
  preferencesQuery,
  savePreferencesField,
  type BuilderPreferencesValue,
  type PreferencesField,
} from "../../queries/preferences.ts";
import type {
  BuilderPreferencesViewProps,
  PreferencesSaveState,
} from "./preferences.types.ts";

const ON_QUIT_QUERY_KEY = ["desktop", "onQuit"] as const;

async function drainPreferencesQueue(args: {
  queryClient: ReturnType<typeof useQueryClient>;
  queuedValueRef: { current: BuilderPreferencesValue | null };
  lastSavedRef: { current: PreferencesField | null };
  setSaveState: (state: PreferencesSaveState) => void;
  setSaveError: (error: string | null) => void;
}) {
  const {
    queryClient,
    queuedValueRef,
    lastSavedRef,
    setSaveState,
    setSaveError,
  } = args;
  while (queuedValueRef.current !== null) {
    const target = queuedValueRef.current;
    queuedValueRef.current = null;
    await queryClient.cancelQueries({ queryKey: keys.preferences });
    const latest = queryClient.getQueryData<PreferencesField>(keys.preferences);
    const baseVersion = lastSavedRef.current?.version ?? latest?.version ?? 0;
    const { saved, conflict } = await savePreferencesField({
      next: target,
      baseVersion,
    });
    lastSavedRef.current = saved;
    if (conflict) {
      queuedValueRef.current = null;
      queryClient.setQueryData<PreferencesField>(keys.preferences, saved);
      setSaveState("failed");
      setSaveError(
        "Your preferences changed elsewhere. Showing the latest saved values.",
      );
      return;
    }
    queryClient.setQueryData<PreferencesField>(
      keys.preferences,
      queuedValueRef.current === null
        ? saved
        : { value: queuedValueRef.current, version: saved.version },
    );
  }
  setSaveState("saved");
  setSaveError(null);
}

function usePreferencesQueue() {
  const queryClient = useQueryClient();
  const [saveState, setSaveState] = useState<PreferencesSaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const inFlightRef = useRef(false);
  const queuedValueRef = useRef<BuilderPreferencesValue | null>(null);
  const lastSavedRef = useRef<PreferencesField | null>(null);

  const flush = async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      await drainPreferencesQueue({
        queryClient,
        queuedValueRef,
        lastSavedRef,
        setSaveState,
        setSaveError,
      });
    } catch (cause) {
      queuedValueRef.current = null;
      if (lastSavedRef.current !== null) {
        queryClient.setQueryData<PreferencesField>(
          keys.preferences,
          lastSavedRef.current,
        );
      }
      setSaveState("failed");
      setSaveError(
        humanFault(cause, "Your preferences could not be saved. Try again."),
      );
    } finally {
      inFlightRef.current = false;
    }
  };

  const enqueue = (
    current: PreferencesField,
    next: BuilderPreferencesValue,
  ) => {
    if (!inFlightRef.current) lastSavedRef.current = current;
    queryClient.setQueryData<PreferencesField>(keys.preferences, {
      value: next,
      version: lastSavedRef.current?.version ?? current.version,
    });
    queuedValueRef.current = next;
    setSaveState("saving");
    setSaveError(null);
    void flush();
  };

  return { queryClient, saveState, saveError, enqueue };
}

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

/** Whether this browser can notify now, also after the person changes it in the browser's own settings. */
function useBrowserNotifies() {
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
  const ask = async () => {
    await Notification.requestPermission();
    setNotifies(browserNotifies());
  };
  return { notifies, ask };
}

export function useBuilderPreferences(): BuilderPreferencesViewProps {
  const afterQuit = useAfterQuit();
  const browser = useBrowserNotifies();
  const { queryClient, saveState, saveError, enqueue } = usePreferencesQueue();

  const query = useQuery(preferencesQuery);

  const update = (patch: Partial<BuilderPreferencesValue>) => {
    const current =
      queryClient.getQueryData<PreferencesField>(keys.preferences) ??
      query.data;
    if (current === undefined) return;
    enqueue(current, { ...current.value, ...patch });
  };

  const onChangeNotifications = (notifications: NotificationPreferences) => {
    update({ notifications });
    // The browser allows the ask only from a click, and every change is one.
    if (notifications.browser !== "never" && browserNotifies() === "unasked")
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
