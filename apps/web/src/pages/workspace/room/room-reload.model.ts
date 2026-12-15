import { useCallback, useEffect, useEffectEvent, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { loadProjectRoom } from "../pane/load-room.ts";
import { createRoomReloader } from "./room-reload.ts";

// The stream says when the room moved. This read covers what it cannot see,
// such as a coordinator run replaced while its old stream stays quiet.
const FALLBACK_RELOAD_MS = 30_000;
// No coordinator's stream announces the next one binding, so an unbound room reads again until it does.
const BIND_POLL_MS = 1_000;
// A handoff binds within seconds; past this the room starts the coordinator itself, so a start the
// server could not make shows its refusal instead of an endless thinking mark.
const BIND_WAIT_MS = 15_000;
// After a run closes, the mirror's commit can trail its last frame.
const SETTLE_RELOAD_MS = [1_000, 3_000, 7_000, 15_000];

/** Reads the room on request, throttled, and on a slow fallback tick. */
export function useRoomReload(projectId: string, status: string): () => void {
  const queryClient = useQueryClient();
  const reloadRef = useRef<() => void>(() => {});

  useEffect(() => {
    const reloader = createRoomReloader(() =>
      loadProjectRoom(projectId, queryClient, status === "active"),
    );
    reloadRef.current = reloader.request;
    const timer = setInterval(reloader.request, FALLBACK_RELOAD_MS);
    return () => {
      clearInterval(timer);
      reloader.dispose();
      reloadRef.current = () => {};
    };
  }, [projectId, queryClient, status]);
  // Asks whichever reader is current when it is called, so its identity never changes.
  return useCallback(() => reloadRef.current(), []);
}

/** Reads the room a few more times while a closed run's reply has not been committed. */
export function useSettleReloads(settling: boolean, reload: () => void) {
  const onReload = useEffectEvent(reload);
  useEffect(() => {
    if (!settling) return;
    const timers = SETTLE_RELOAD_MS.map((ms) =>
      setTimeout(() => onReload(), ms),
    );
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [settling]);
}

/** Reads an unbound room until its coordinator binds, and starts one itself after a while. */
export function useBindPoll(
  awaitingBind: boolean,
  reload: () => void,
  startCoordinator: () => Promise<void>,
) {
  const onReload = useEffectEvent(reload);
  const start = useEffectEvent(startCoordinator);
  useEffect(() => {
    if (!awaitingBind) return;
    const timer = setInterval(() => onReload(), BIND_POLL_MS);
    const fallback = setTimeout(() => void start(), BIND_WAIT_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(fallback);
    };
  }, [awaitingBind]);
}
