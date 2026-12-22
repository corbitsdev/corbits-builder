import {
  NotificationFeed,
  type Presence,
} from "@corbits-builder/schemas/notifications";
import { readJson } from "../lib/json.ts";
import {
  apiFetch,
  serverEventSourceCredentials,
  serverUrl,
  tenantPath,
} from "./transport.ts";

const notificationsPath = (tenantId: string) =>
  `${tenantPath(tenantId)}/notifications`;

/** How long to wait before a stream the server refused is opened again. */
const RETRY_MS = 5_000;

/**
 * Calls `onFeed` with the workspace's feed now and each time it changes; returns how to stop.
 * A browser allows about six connections to one server and each tab already holds one for its
 * project, so one tab holds this stream, for as long as it has the lock, and tells the others.
 */
export function followNotifications(
  tenantId: string,
  onFeed: (feed: NotificationFeed) => void,
): () => void {
  const name = notificationsPath(tenantId);
  const channel = new BroadcastChannel(name);
  let stop = new AbortController();
  // What the stream last said; only the tab that holds it has any.
  let latest: string | undefined;
  const receive = (data: string) => {
    const feed = readJson(data, NotificationFeed);
    if (feed !== null) onFeed(feed);
  };
  const hold = (signal: AbortSignal) =>
    new Promise<void>((release) => {
      let source: EventSource;
      let retry: number | undefined;
      const connect = () => {
        source = new EventSource(serverUrl(name), {
          withCredentials: serverEventSourceCredentials(),
        });
        source.addEventListener("feed", ({ data }: MessageEvent<string>) => {
          latest = data;
          channel.postMessage(data);
          receive(data);
        });
        // A dropped connection comes back by itself, but not one answered with an HTTP error.
        source.addEventListener("error", () => {
          if (source.readyState === EventSource.CLOSED)
            retry = window.setTimeout(connect, RETRY_MS);
        });
      };
      connect();
      signal.addEventListener("abort", () => {
        window.clearTimeout(retry);
        source.close();
        latest = undefined;
        release();
      });
    });
  channel.addEventListener("message", ({ data }: MessageEvent<string>) => {
    if (data !== "ask") receive(data);
    else if (latest !== undefined) channel.postMessage(latest);
  });
  const follow = () => {
    // Stops the earlier one first: the page's first pageshow can come after this started.
    stop.abort();
    stop = new AbortController();
    const { signal } = stop;
    channel.postMessage("ask");
    // Plain http to another host has no locks: there each tab holds its own stream.
    if ("locks" in navigator)
      // Settled, as it rejects when stopped while another tab held the stream.
      void Promise.allSettled([
        navigator.locks.request(name, { signal }, () => hold(signal)),
      ]);
    else void hold(signal);
  };
  // A browser keeps a page that was left, lock and all, in case the person comes back: the page
  // gives the stream up as it is left, and follows again if they do.
  const leave = () => stop.abort();
  window.addEventListener("pagehide", leave);
  window.addEventListener("pageshow", follow);
  follow();
  return () => {
    leave();
    window.removeEventListener("pagehide", leave);
    window.removeEventListener("pageshow", follow);
    channel.close();
  };
}

/** Tells the server whether the person is looking at Builder, and at which project. */
export async function reportPresence(
  tenantId: string,
  presence: Presence,
): Promise<void> {
  await apiFetch(`${notificationsPath(tenantId)}/here`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(presence),
    // A report made as the page closes still leaves.
    keepalive: true,
  });
}
