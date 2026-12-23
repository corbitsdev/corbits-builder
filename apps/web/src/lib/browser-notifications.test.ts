import { afterEach, expect, test } from "bun:test";
import { feed as feedOf } from "@corbits-builder/schemas/notifications.fixtures";
import { browserNotifies, browserPlace } from "./browser-notifications.ts";

const feed = feedOf(
  [
    {
      projectId: "p1",
      title: "Landing page",
      state: "question",
      text: "Which color?",
    },
  ],
  { browser: "needed" },
);

/** A browser with this permission, or without notifications, and what happens in it. */
function browser(permission?: NotificationPermission) {
  const events: string[] = [];
  const made: EventTarget[] = [];
  class FakeNotification extends EventTarget {
    static permission = permission;
    constructor(title: string, { body, tag }: NotificationOptions) {
      super();
      made.push(this);
      events.push(`show ${title}, ${body}, ${tag}`);
    }
    close() {
      events.push("close");
    }
  }
  const globals = {
    window: { focus: () => events.push("focus") },
    document: { hasFocus: () => false },
    ...(permission && { Notification: FakeNotification }),
  };
  for (const [name, value] of Object.entries(globals))
    Object.defineProperty(globalThis, name, { value, configurable: true });
  return { events, made, open: (id: string) => events.push(`open ${id}`) };
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "document");
  Reflect.deleteProperty(globalThis, "Notification");
});

const SHOWN = "show Landing page, Which color?, p1:question:Which color?";

test("a notice shows, a click opens its project, and it closes when it goes away", () => {
  const { events, made, open } = browser("granted");
  const show = browserPlace(open);
  show(feed);
  expect(events).toEqual([SHOWN]);
  made[0]?.dispatchEvent(new Event("click"));
  const clicked = [SHOWN, "focus", "open p1", "close"];
  expect(events).toEqual(clicked);
  show({ ...feed, projects: [] });
  expect(events).toEqual([...clicked, "close"]);
});

test.each([undefined, "default"] as const)(
  "nothing shows when the permission is %p",
  (permission) => {
    const { events, open } = browser(permission);
    const show = browserPlace(open);
    show(feed);
    show(undefined);
    expect(events).toEqual([]);
  },
);

test.each([
  [undefined, "unsupported"],
  ["denied", "blocked"],
  ["default", "unasked"],
  ["granted", "allowed"],
] as const)(
  "with the permission %p notifying is %s",
  (permission, notifies) => {
    browser(permission);
    expect(browserNotifies()).toBe(notifies);
  },
);
