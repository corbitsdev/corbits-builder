import { useMemo, useSyncExternalStore } from "react";

const clockListeners = new Set<() => void>();
let clockNow = Date.now();
let clockTimer: ReturnType<typeof setInterval> | null = null;

function subscribeClock(onChange: () => void): () => void {
  if (clockListeners.size === 0) {
    clockNow = Date.now();
    clockTimer = setInterval(() => {
      clockNow = Date.now();
      for (const listener of clockListeners) listener();
    }, 1_000);
  }
  clockListeners.add(onChange);
  return () => {
    clockListeners.delete(onChange);
    if (clockListeners.size === 0 && clockTimer !== null) {
      clearInterval(clockTimer);
      clockTimer = null;
    }
  };
}

function createElapsedStore(since?: string | null) {
  const parsed = since ? Date.parse(since) : Number.NaN;
  let started = parsed;
  let elapsed = 0;

  const subscribe = (onChange: () => void): (() => void) => {
    const sync = () => {
      elapsed = Math.max(0, clockNow - started);
      onChange();
    };
    const unsubscribe = subscribeClock(sync);
    if (Number.isNaN(started)) started = clockNow;
    elapsed = Math.max(0, clockNow - started);
    return unsubscribe;
  };

  const getSnapshot = () => elapsed;
  return { subscribe, getSnapshot };
}

export function clock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

/**
 * Milliseconds since `since`, ticking every second. `since` is a recorded
 * timestamp — the outgoing mail's, not an inferred run start — so the count
 * is the same after a reload as it was before it.
 */
export function useElapsedMs(since?: string | null): number {
  const store = useMemo(() => createElapsedStore(since), [since]);
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}
