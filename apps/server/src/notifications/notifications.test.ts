import {
  DEFAULT_NOTIFICATIONS,
  type NotificationFeed,
  type ProjectStanding,
} from "@corbits-builder/schemas/notifications";
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mountAuth } from "../auth/auth.ts";
import {
  createLocalSessionCookie,
  SINGLE_USER,
} from "../auth/local-session.ts";
import { Router } from "../auth/router.ts";
import * as dbModule from "../db/db.ts";
import { env } from "../db/environment.ts";
import { Store } from "../db/store.ts";
import { Standings } from "../projects/standings.ts";
import { Notifications } from "./notifications.ts";

const TENANT = "ws-notifications-test";
const FEED_URL = `http://localhost:8100/api/tenants/${TENANT}/notifications`;
const WORKING: ProjectStanding = {
  projectId: "p1",
  title: "Shop",
  state: "working",
};

const originalSingleUser = env.BUILDER_SINGLE_USER;
let spies: { mockRestore(): void }[] = [];

beforeEach(() => {
  env.BUILDER_SINGLE_USER = true;
  spies = [
    spyOn(dbModule, "readDoc").mockResolvedValue(undefined),
    spyOn(dbModule, "writeDoc").mockResolvedValue(undefined),
  ];
});

afterEach(() => {
  env.BUILDER_SINGLE_USER = originalSingleUser;
  for (const spy of spies) spy.mockRestore();
});

const event = (feed: NotificationFeed) =>
  `event: feed\ndata: ${JSON.stringify(feed)}\n\n`;

async function setUp(unopened?: Standings) {
  const store = await Store.open();
  store.state.workspaces.push({
    id: TENANT,
    name: "Notifications Test",
    ownerId: SINGLE_USER.id,
    createdAt: new Date().toISOString(),
  });
  const standings = unopened ?? new Standings();
  const now: NotificationFeed = {
    projects: [WORKING],
    preferences: DEFAULT_NOTIFICATIONS,
    here: false,
  };
  if (!unopened) spyOn(standings, "of").mockImplementation(() => now.projects);
  const seen = spyOn(standings, "seen");
  const notifications = new Notifications(
    store,
    { preferencesFor: () => ({ notifications: now.preferences }) },
    standings,
  );
  const router = new Router(store);
  mountAuth(router, store);
  notifications.mount(router);
  const cookie =
    createLocalSessionCookie(new Request(FEED_URL)).split(";")[0] ?? "";
  const headers = { host: "localhost:8100", cookie };
  const report = async (body: unknown) => {
    const response = await router.fetch(
      new Request(`${FEED_URL}/here`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
    return response.status;
  };
  const listen = async () => {
    const gone = new AbortController();
    const response = await router.fetch(
      new Request(FEED_URL, { headers, signal: gone.signal }),
    );
    const reader = response.body
      ?.pipeThrough(new TextDecoderStream())
      .getReader();
    return { gone, next: async () => (await reader?.read())?.value };
  };
  return { store, now, seen, notifications, report, listen };
}

test("the feed comes at once, then only when it differs", async () => {
  const { store, now, report, listen } = await setUp();
  const { gone, next } = await listen();
  expect(await next()).toBe(event(now));

  // Nothing differs after the first save, so the next event is the second save's.
  await store.save();
  now.preferences = { ...DEFAULT_NOTIFICATIONS, when: "always" };
  await store.save();
  expect(await next()).toBe(event(now));

  // A person who arrives is news too.
  await report({ here: true });
  now.here = true;
  expect(await next()).toBe(event(now));

  gone.abort();
  expect(await next()).toBeUndefined();
});

test("the first feed holds a project nobody opened, which is read once", async () => {
  let reads = 0;
  const { now, listen } = await setUp(
    new Standings(
      () => [
        {
          projectId: "p2",
          tenantId: TENANT,
          title: "Blog",
          status: "active",
          shippedAt: null,
          profile: null,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      () => {
        reads++;
        return Promise.resolve({ state: "question" });
      },
    ),
  );
  now.projects = [{ projectId: "p2", title: "Blog", state: "question" }];

  const first = await listen();
  expect(await first.next()).toBe(event(now));
  const second = await listen();
  expect(await second.next()).toBe(event(now));
  expect(reads).toBe(1);

  first.gone.abort();
  second.gone.abort();
});

test("a person is here from their report until they leave", async () => {
  const { seen, notifications, report } = await setUp();
  const here = () => notifications.feed(TENANT, SINGLE_USER.id).here;
  expect(here()).toBe(false);

  expect(await report({ here: true, projectId: "p1" })).toBe(204);
  expect(here()).toBe(true);
  expect(seen).toHaveBeenCalledWith(TENANT, "p1");

  expect(await report({ here: false })).toBe(204);
  expect(here()).toBe(false);
  expect(await report({ here: "yes" })).toBe(400);
});

test("a report older than a minute no longer counts", async () => {
  const { notifications, report } = await setUp();
  await report({ here: true });
  const later = Date.now() + 60_000;
  spies.push(spyOn(Date, "now").mockReturnValue(later));
  expect(notifications.feed(TENANT, SINGLE_USER.id).here).toBe(false);
});
