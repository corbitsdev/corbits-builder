import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type {
  BuilderPreferencesValue,
  PreferencesSaveState,
} from "../lib/builder-preferences.ts";
import { humanFault } from "../lib/human-fault.ts";
import { keys } from "./keys.ts";
import { savePreferencesField, type PreferencesField } from "./preferences.ts";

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

/** Saves changes to the preferences one after another, and tells of a newer saved version. */
export function usePreferencesSave() {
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

  const update = (patch: Partial<BuilderPreferencesValue>) => {
    const current = queryClient.getQueryData<PreferencesField>(
      keys.preferences,
    );
    if (current === undefined) return;
    enqueue(current, { ...current.value, ...patch });
  };

  return { saveState, saveError, update };
}
