import { expect, test } from "bun:test";
import {
  DEFAULT_NOTIFICATIONS,
  type NotificationFeed,
} from "@corbits-builder/schemas/notifications";
import { followFeed } from "./feed.ts";

const FEED: NotificationFeed = {
  // A line separator in a title is still one line of the stream.
  projects: [{ projectId: "p-1", title: "Shop\u2028floor", state: "working" }],
  preferences: DEFAULT_NOTIFICATIONS,
  here: false,
};
const EVENT = `event: feed\ndata: ${JSON.stringify(FEED)}\n\n`;

/** Follows a server that answers each connection with the next response, and the last one forever. */
function follow(...responses: (() => Response)[]) {
  const feeds: NotificationFeed[] = [];
  let connections = 0;
  const stop = followFeed({
    fetch: async () => {
      const respond = responses[Math.min(connections, responses.length - 1)];
      connections += 1;
      if (respond === undefined) throw new Error("No response");
      return respond();
    },
    url: "http://localhost:8100/feed",
    onFeed: (feed) => feeds.push(feed),
    retryMs: 1,
  });
  return { feeds, stop, connections: () => connections };
}

function stream(chunks: string[], end = true): () => Response {
  return () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks)
            controller.enqueue(new TextEncoder().encode(chunk));
          if (end) controller.close();
        },
      }),
    );
}

test("a feed split at every character arrives once and whole; a ping and an invalid feed do not", async () => {
  const invalid = 'event: feed\ndata: {"projects":1}\n\n';
  const sent = `event: ping\ndata: {}\n\n${invalid}${EVENT}`;
  const { feeds, stop } = follow(stream(sent.split(""), false));
  await Bun.sleep(20);
  stop();
  expect(feeds).toEqual([FEED]);
});

test("connects again after a refusal, a failure and the end of a stream, until stopped", async () => {
  const { feeds, stop, connections } = follow(
    () => new Response("", { status: 401 }),
    () => {
      throw new Error("Connection refused");
    },
    stream([EVENT]),
  );
  while (feeds.length < 2) await Bun.sleep(1);
  stop();
  const stopped = connections();
  expect(stopped).toBeGreaterThanOrEqual(4);
  await Bun.sleep(20);
  expect(connections()).toBe(stopped);
});
