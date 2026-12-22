import { describe, expect, test } from "bun:test";
import {
  DEFAULT_NOTIFICATIONS,
  type NotificationFeed,
  type NotificationPreferences,
} from "@corbits-builder/schemas/notifications";
import { needingYou, tabStates } from "./tab-states.ts";

const feed = (
  preferences: Partial<NotificationPreferences>,
): NotificationFeed => ({
  projects: [
    { projectId: "a", title: "Bakery orders", state: "question" },
    { projectId: "b", title: "Dog walking bookings", state: "approval" },
    { projectId: "c", title: "Café staff rota", state: "error" },
    { projectId: "d", title: "Book club", state: "working" },
    { projectId: "e", title: "Garden planner", state: "done" },
  ],
  preferences: { ...DEFAULT_NOTIFICATIONS, ...preferences },
  here: false,
});

describe("notifications in Builder", () => {
  test("tabs show what the person asked to hear about; only what waits on them counts", () => {
    expect([...tabStates(feed({ what: ["decision", "step"] }))]).toEqual([
      ["a", "question"],
      ["b", "approval"],
      ["d", "working"],
    ]);
    expect(needingYou(feed({ what: ["decision", "step"] }))).toBe(2);
    const everything = feed({ what: ["decision", "answer", "failed", "step"] });
    expect(tabStates(everything).size).toBe(5);
    expect(needingYou(everything)).toBe(3);
  });

  test("nothing shows before the feed arrives, or when Builder is not a place the person chose", () => {
    for (const none of [undefined, feed({ where: ["computer", "browser"] })]) {
      expect(tabStates(none).size).toBe(0);
      expect(needingYou(none)).toBe(0);
    }
  });
});
