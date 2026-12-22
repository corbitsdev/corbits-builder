import { setTimeout as sleep } from "node:timers/promises";
import { NotificationFeed } from "@corbits-builder/schemas/notifications";

// Not `.`: it stops at a line separator inside a title.
const FEED_EVENT = /^event: feed\ndata: ([^\n]+)$/m;

/**
 * Follows the feed at `url` until stopped: calls `onFeed` with each feed, and connects again after
 * the stream ends or fails. The caller passes the fetch that carries the window's session cookie.
 */
export function followFeed(options: {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  url: string;
  onFeed: (feed: NotificationFeed) => void;
  /** How long to wait before connecting again. */
  retryMs?: number;
}): () => void {
  const { url, onFeed, retryMs = 2_000 } = options;
  const abort = new AbortController();
  const { signal } = abort;

  const read = async () => {
    const response = await options.fetch(url, {
      headers: { accept: "text/event-stream" },
      signal,
    });
    if (!response.ok || response.body === null) return;
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of response.body) {
      const blocks = (rest + decoder.decode(chunk, { stream: true })).split(
        "\n\n",
      );
      rest = blocks.pop() ?? "";
      for (const block of blocks) {
        const data = FEED_EVENT.exec(block)?.[1];
        if (data === undefined) continue;
        const feed: unknown = JSON.parse(data);
        // In its own turn, so an error in onFeed surfaces instead of passing for a lost connection.
        if (NotificationFeed.allows(feed)) queueMicrotask(() => onFeed(feed));
      }
    }
  };

  void (async () => {
    while (!signal.aborted) {
      // A server that is restarting refuses or drops the connection; the next turn tries again.
      await read().catch(() => {});
      await sleep(retryMs);
    }
  })();
  return () => abort.abort();
}
