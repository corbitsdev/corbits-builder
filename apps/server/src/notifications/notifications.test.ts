import {
  DEFAULT_NOTIFICATIONS,
  type NotificationFeed,
  type ProjectStanding,
} from "@corbits-builder/schemas/notifications";
import { feed as feedOf } from "@corbits-builder/schemas/notifications.fixtures";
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
import { record } from "../projects/standings.fixtures.ts";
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
  const standings =
    unopened ??
    new Standings(
      () => [],
      () => Promise.resolve(undefined),
    );
  const now = feedOf([WORKING]);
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
  now.preferences = { ...DEFAULT_NOTIFICATIONS, computer: "never" };
  await store.save();
  expect(await next()).toBe(event(now));

  // A person who arrives is news too.
  await report({ here: true });
  now.here = true;
  expect(await next()).toBe(event(now));

  gone.abort();
  expect(await next()).toBeUndefined();
});

test("the first feed holds a project nobody opened", async () => {
  const { now, listen } = await setUp(
    new Standings(
      () => [record("p2", "Blog", TENANT)],
      () => Promise.resolve({ state: "question" }),
    ),
  );
  now.projects = [{ projectId: "p2", title: "Blog", state: "question" }];

  const { gone, next } = await listen();
  expect(await next()).toBe(event(now));
  gone.abort();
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

test("the switches saved before there was one choice open as the choice, with the other preferences kept", async () => {
  const saved = (notifications: unknown) => ({
    preferences: {
      value: { personality: "direct", notifications },
      version: 3,
    },
  });
  spyOn(dbModule, "readDoc").mockResolvedValue({
    settings: {
      [TENANT]: {
        "personal:switches": saved({
          what: ["decision", "answer"],
          where: ["computer"],
          when: "always",
        }),
        "personal:choice": saved({ computer: "never", browser: "needed" }),
      },
    },
  });
  const { state } = await Store.open();
  expect(state.settings[TENANT]).toEqual({
    "personal:switches": saved({ computer: "finished", browser: "never" }),
    "personal:choice": saved({ computer: "never", browser: "needed" }),
  });
});
