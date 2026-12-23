import {
  needsYou,
  waiting,
  type NotificationFeed,
} from "@corbits-builder/schemas/notifications";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { workspaceTenantId } from "../api/auth.ts";
import { followNotifications, reportPresence } from "../api/notifications.ts";
import type { TabState } from "../components/shell-header/shell-header.types.ts";
import { browserPlace } from "./browser-notifications.ts";
import { desktopBridge } from "./desktop-bridge.ts";

/** How often a page being looked at says so again. */
const PRESENCE_MS = 30_000;

/**
 * Follows the open workspace's feed: the page's title, the browser's notifications and the desktop
 * app show it, and the server hears whether the person is looking. Returns what each project's tab
 * marks: that it waits on the person, or is done when they chose to hear of that. Until `ready`,
 * there is no workspace to follow.
 */
export function useNotifications(
  ready: boolean,
  selected: string | null,
  openProject: (projectId: string) => void,
): ReadonlyMap<string, TabState> {
  const [followed, setFollowed] = useState<{
    tenantId: string;
    feed?: NotificationFeed;
  }>();
  // What was followed before signing out is not shown.
  const { tenantId, feed } = (ready ? followed : undefined) ?? {};
  const [title] = useState(() => document.title);
  const open = useEffectEvent(openProject);
  // What the server was last told, kept while the effect below starts again.
  const said = useRef(false);

  useEffect(() => {
    if (!ready) return;
    let stopped = false;
    let stop = () => {};
    const sync =
      desktopBridge === undefined
        ? browserPlace((projectId) => open(projectId))
        : undefined;
    const follow = async () => {
      const id = await workspaceTenantId();
      if (stopped) return;
      setFollowed({ tenantId: id });
      desktopBridge?.followWorkspace?.(id);
      stop = followNotifications(id, (next) => {
        setFollowed({ tenantId: id, feed: next });
        sync?.(next);
      });
    };
    void follow();
    return () => {
      stopped = true;
      stop();
      sync?.(undefined);
      desktopBridge?.followWorkspace?.(undefined);
    };
  }, [ready]);

  useEffect(
    () => desktopBridge?.onOpenProject?.((projectId) => open(projectId)),
    [],
  );

  // The effect below also runs when this changes: a project that turns done on screen is seen at once.
  const standing = feed?.projects.find(
    ({ projectId }) => projectId === selected,
  )?.state;
  useEffect(() => {
    if (tenantId === undefined) return;
    const send = async (here: boolean) => {
      try {
        await reportPresence(tenantId, {
          here,
          ...(here && selected !== null ? { projectId: selected } : {}),
        });
      } catch {
        // The next report corrects one that failed.
      }
    };
    // Clicking into a preview blurs the page while it still has focus, and leaving from inside one
    // tells the page nothing: neither event is to be trusted, so the page also watches its focus.
    const report = () => {
      said.current = document.hasFocus();
      void send(said.current);
    };
    const watch = setInterval(() => {
      if (document.hasFocus() !== said.current) report();
    }, 1_000);
    // A tab in the background stays silent, so it cannot say the person left another one.
    const repeat = () => {
      if (document.hasFocus()) report();
    };
    const left = () => {
      if (document.hasFocus()) void send(false);
    };
    repeat();
    const timer = setInterval(repeat, PRESENCE_MS);
    window.addEventListener("focus", report);
    window.addEventListener("blur", report);
    window.addEventListener("pagehide", left);
    window.addEventListener("pageshow", repeat);
    return () => {
      clearInterval(watch);
      clearInterval(timer);
      window.removeEventListener("focus", report);
      window.removeEventListener("blur", report);
      window.removeEventListener("pagehide", left);
      window.removeEventListener("pageshow", repeat);
    };
  }, [tenantId, selected, standing]);

  const count = waiting(feed);
  useEffect(() => {
    document.title = count > 0 ? `(${String(count)}) ${title}` : title;
  }, [count, title]);

  const place = desktopBridge === undefined ? "browser" : "computer";
  const hearsDone = feed?.preferences[place] === "finished";
  return new Map(
    feed?.projects.flatMap(({ projectId, state }) =>
      state !== "working" && (needsYou(state) || hearsDone)
        ? [[projectId, state] as const]
        : [],
    ),
  );
}
