import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationPreferences } from "@corbits-builder/schemas/notifications";
import {
  DEFAULT_QUESTIONS,
  readBuilderPreferences,
} from "@corbits-builder/schemas/settings";
import { type } from "arktype";
import { workspaceTenantId } from "../../api/auth.ts";
import {
  ProductApiError,
  serverCredentials,
  serverOrigin,
} from "../../api/transport.ts";
import { desktopBridge } from "../../lib/desktop-bridge.ts";
import { humanFault } from "../../lib/human-fault.ts";
import type {
  BuilderPreferencesValue,
  BuilderPreferencesViewProps,
  PreferencesSaveState,
} from "./preferences.types.ts";

const PREFERENCES_QUERY_KEY = ["builderPreferences", "field"] as const;
const ON_QUIT_QUERY_KEY = ["desktop", "onQuit"] as const;

const DEFAULT_PREFERENCES: BuilderPreferencesValue = {
  personality: "warm",
  verbosity: "balanced",
  technicalSpeak: "plain",
  questions: DEFAULT_QUESTIONS,
  askBeforeDesign: true,
  askBeforeBuild: true,
};

const PreferencesFieldSchema = type({
  value: "unknown",
  version: "number.integer >= 0",
});

const PersonalSettingsResponse = type({
  fields: {
    "preferences?": PreferencesFieldSchema,
  },
});

const SavePreferencesReceipt = type({
  record: PersonalSettingsResponse,
  "conflicts?": type({ field: "string" }).array(),
});

type PreferencesField = {
  value: BuilderPreferencesValue;
  version: number;
};

type SaveVariables = {
  next: BuilderPreferencesValue;
  baseVersion: number;
};

function personalSettingsUrl(tenantId: string): string {
  return `${serverOrigin()}/api/tenants/${encodeURIComponent(tenantId)}/settings/me`;
}

function normalizeField(
  field: typeof PreferencesFieldSchema.infer | undefined,
): PreferencesField {
  return {
    value: { ...DEFAULT_PREFERENCES, ...readBuilderPreferences(field?.value) },
    version: field?.version ?? 0,
  };
}

async function fetchPreferencesField(): Promise<PreferencesField> {
  const tenantId = await workspaceTenantId();
  const response = await fetch(personalSettingsUrl(tenantId), {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
    credentials: serverCredentials(),
  });
  if (!response.ok) throw new ProductApiError(response);
  const parsed = PersonalSettingsResponse(await response.json());
  if (parsed instanceof type.errors) {
    throw new Error("Your preferences could not be read.");
  }
  return normalizeField(parsed.fields.preferences);
}

async function savePreferencesField({
  next,
  baseVersion,
}: SaveVariables): Promise<{ saved: PreferencesField; conflict: boolean }> {
  const tenantId = await workspaceTenantId();
  const response = await fetch(`${personalSettingsUrl(tenantId)}/save`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    cache: "no-store",
    credentials: serverCredentials(),
    body: JSON.stringify({
      command: "save_settings",
      idempotencyKey: crypto.randomUUID(),
      fields: {
        preferences: {
          value: next,
          baseVersion,
        },
      },
    }),
  });
  if (!response.ok) throw new ProductApiError(response);
  const parsed = SavePreferencesReceipt(await response.json());
  if (parsed instanceof type.errors) {
    throw new Error("Your preferences could not be saved.");
  }
  const conflict =
    parsed.conflicts?.some((item) => item.field === "preferences") === true;
  return {
    saved: normalizeField(parsed.record.fields.preferences),
    conflict,
  };
}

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
    await queryClient.cancelQueries({ queryKey: PREFERENCES_QUERY_KEY });
    const latest = queryClient.getQueryData<PreferencesField>(
      PREFERENCES_QUERY_KEY,
    );
    const baseVersion = lastSavedRef.current?.version ?? latest?.version ?? 0;
    const { saved, conflict } = await savePreferencesField({
      next: target,
      baseVersion,
    });
    lastSavedRef.current = saved;
    if (conflict) {
      queuedValueRef.current = null;
      queryClient.setQueryData<PreferencesField>(PREFERENCES_QUERY_KEY, saved);
      setSaveState("failed");
      setSaveError(
        "Your preferences changed elsewhere. Showing the latest saved values.",
      );
      return;
    }
    queryClient.setQueryData<PreferencesField>(
      PREFERENCES_QUERY_KEY,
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
          PREFERENCES_QUERY_KEY,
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
    queryClient.setQueryData<PreferencesField>(PREFERENCES_QUERY_KEY, {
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
function useKeepRunning(): BuilderPreferencesViewProps["keepRunning"] {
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
    on: choice === "keep",
    onChange: (on) => {
      const next = on ? "keep" : "quit";
      queryClient.setQueryData(ON_QUIT_QUERY_KEY, next);
      void bridge.set(next);
    },
  };
}

async function notificationsAllowed(): Promise<boolean> {
  if (desktopBridge !== undefined)
    return (await desktopBridge.notifications?.allowed()) ?? true;
  return "Notification" in window && Notification.permission !== "denied";
}

function useBlockedNotifications(): BuilderPreferencesViewProps["blocked"] {
  const { data: allowed } = useQuery({
    queryKey: ["notificationsAllowed"],
    queryFn: notificationsAllowed,
    // Nothing tells the page when the person allows them, there or in the question macOS shows.
    refetchInterval: 2_000,
    meta: { persist: false },
  });
  if (allowed !== false) return null;
  const system = desktopBridge?.notifications;
  return system === undefined
    ? {}
    : { onOpenSettings: () => void system.openSettings() };
}

export function useBuilderPreferences(): BuilderPreferencesViewProps {
  const blocked = useBlockedNotifications();
  const keepRunning = useKeepRunning();
  const { queryClient, saveState, saveError, enqueue } = usePreferencesQueue();

  const query = useQuery({
    queryKey: PREFERENCES_QUERY_KEY,
    meta: { persist: false },
    queryFn: fetchPreferencesField,
  });

  const update = (patch: Partial<BuilderPreferencesValue>) => {
    const current =
      queryClient.getQueryData<PreferencesField>(PREFERENCES_QUERY_KEY) ??
      query.data;
    if (current === undefined) return;
    enqueue(current, { ...current.value, ...patch });
  };

  const onChangeNotifications = (notifications: NotificationPreferences) => {
    update({ notifications });
    // The browser allows the ask only from a click, and every change is one. Safari on iPhone has no Notification.
    if (
      notifications.where.includes("browser") &&
      "Notification" in window &&
      Notification.permission === "default"
    )
      void Notification.requestPermission();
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
    blocked,
    keepRunning,
    onRetryRead: () => void query.refetch(),
    onChangePersonality: (personality) => update({ personality }),
    onChangeVerbosity: (verbosity) => update({ verbosity }),
    onChangeTechnicalSpeak: (technicalSpeak) => update({ technicalSpeak }),
    onChangeQuestions: (questions) => update({ questions }),
    onToggleAskBeforeDesign: (askBeforeDesign) => update({ askBeforeDesign }),
    onToggleAskBeforeBuild: (askBeforeBuild) => update({ askBeforeBuild }),
    onChangeNotifications,
  };
}
